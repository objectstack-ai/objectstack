// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/packages` domain — extracted dispatcher body (ADR-0076 D11 step ③,
 * PR-5). Package management: list/install/enable/disable, ADR-0033 draft
 * publish/discard, ADR-0067 commit history & rollback, ADR-0070 export /
 * the move of loose items / duplicate, and delete. Since D11 step ② (#3142) the
 * whole family flows through `dispatch()` (single pipeline), which this
 * extraction preserves — only the body's home changes.
 */

import { CoreServiceName } from '@objectstack/spec/system';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { FIELD_FILE_SERVICE, type IFieldFileService } from '@objectstack/spec/contracts';
// [#5320] A's mechanical half of the fork ruling: on export, view artifacts
// are PARTITIONED — containers travel in `views:`, expanded items a travelling
// container re-derives exactly are folded away (the import side's own
// expansion recreates them), and everything else (tenant-authored standalone
// ViewItems, flattened overlays, edited expanded items) travels under the
// declared `viewItems:` channel the registration loop ingests.
import { ASSEMBLED_VIEW_ITEMS_KEY, partitionAssembledViewArtifacts } from '@objectstack/spec/ui';
// The rule the source loaders expand a package's containers by, so that the
// export folds what an import of it will expand again (#45030).
import { deriveViewContainerObject, expandPackagedViewContainer, packageBodyDeclaresObject } from '@objectstack/metadata/view-container';
import {
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
} from '@objectstack/core';
// [#7033 / #7023] The read gate reuses the SAME "builder" capability set the
// object-schema mask exempts (ADR-0106 D4) — REFERENCED, never re-spelled, so
// the package-read cohort cannot drift from the metadata mask's exemption.
// [#7020] That constant became the DERIVED union (write gate ∪ read-only
// exemptions) when the maintainer ruled the two sets must not be hand-kept
// separately. This gate wants the read-only half specifically: its cohort was
// ruled on its own terms (#7033 / #7023) and pinned WRITE-only callers OUT
// (`packages-capability-gate.test.ts`, beside this file), so it names
// `OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES` — same value it read before,
// no re-ruling of the package cohort as a side effect of #7020.
import { OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES, isCodeArtifactBody, itemDiscriminator } from '@objectstack/metadata-core';
// [#28411, ADR-0146 D8 item 4] The per-package customization read's three
// sources, each read from its owner: the pair's id and a pair's base
// (`@objectstack/spec/kernel`, the one spelling of the suffix), and the
// activation ledger's one reader (`@objectstack/core`).
import { customizationBasePackageId, ORGANIZATION_CUSTOMIZATION_METADATA_TYPES, SYNCABLE_PACKAGE_METADATA_TYPES } from '@objectstack/spec/kernel';
// [#36626, ADR-0146 D10] The arrangement keys an extension writes, read through
// the spec's one reading of the frozen list (`CUSTOM_ARRANGEMENT_KEYS`), the one
// the registry fold and the doors' judge read.
import { CUSTOM_ARRANGEMENT_KEYS, extensionArrangementKeys } from '@objectstack/spec/data';
import { listPackageMetadataActivations, METADATA_ACTIVATION_TABLE } from '@objectstack/core';
import type { GetPackageCustomizationsResponse } from '@objectstack/spec/api';
// [ADR-0131 D3 · D12 items 7–8] The walled refusal's one predicate, asked by
// every package write door below, never restated here.
import { walledCatalogWriteVerdict } from '@objectstack/metadata-core';
// [ADR-0161 K4, guard two] Source admission, asked for each knowledge source a
// duplicate would copy (`refuseDuplicatedKnowledgeSources`).
import { authoredKnowledgeSourceRefusal } from '@objectstack/metadata-core';
import { resolveKnowledgeServiceForSave } from '../knowledge-service-lookup.js';
import { canonicalMetaUrlType } from '@objectstack/spec/shared';
import { isMissingTableError } from '@objectstack/types';
import { standaloneActionOwnerKey } from '@objectstack/objectql';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { packagePatchBodyKeyRefusal, packagePatchBodyTypeRefusal } from './package-patch-body-keys.js';
// [#21727] ADR-0087 D1's protocol handshake and the brand predicate for its
// refusal. The install branch asks the predicate ahead of its generic catch,
// and its no-protocol fallback runs the same handshake.
// [#21762] The refusal's answer is the shared one, which the install-local door
// (`@objectstack/cloud-connection`) gives too: imported, never restated.
import {
    assertDeclaredDependencies,
    assertPlatformRelease,
    assertProtocolCompat,
    dependencyMissingAnswer,
    isDependencyMissingError,
    isPlatformIncompatibleError,
    isProtocolIncompatibleError,
    platformIncompatibleAnswer,
    protocolIncompatibleAnswer,
    type InstalledDependencyRecord,
    // [ADR-0146 D3 · ruling record 6691022506] The pair of a package, looked up
    // through the App that carries it, over the engine registry's manifests.
    installedManifestsOf,
    pairOf,
    pairsOf,
    type InstalledPackageSource,
} from '@objectstack/metadata-core';
// [#7560] ADR-0070's read-only-package rule — the SAME predicate the metadata
// authoring path asks before refusing a write INTO a platform package
// (`saveMetaItem` → `WRITABLE_PACKAGE_REQUIRED`). Imported, never re-spelled:
// this defect existed precisely because the lifecycle routes had no copy of it,
// and a second copy would be the next place it drifts.
import { isWritablePackage, READ_ONLY_PACKAGE_SCOPES, refuseNamespaceObjectNameClashes } from '@objectstack/metadata-protocol';
// [ADR-0146 D3] The pair-shaped-id predicate the install primitive asks — asked
// at `POST /packages` too, ahead of both its install limbs; and, the same way,
// its [ADR-0029 D7] refusal of a runtime-created package's navigation contributions.
import { customizationPairManifestRefusal, runtimeNavigationContributionsRefusal } from '@objectstack/metadata-protocol';
import { isPlatformReservedMarkerError, platformReservedMarkerRefusal } from '@objectstack/metadata-core';
// [#28117] The one reader of a manifest's declared dependency ids (ADR-0141),
// shared with the registry's co-owner gate.
import { declaredDependencyIds, userTextLocalesOf } from '@objectstack/core';
// [#28914, ADR-0141 D5] The one sorter of installed packages by their declared
// dependencies: the order a boot hydrates them in is the order the
// whole-deployment export lists them in.
import { orderHydrationBatch } from '@objectstack/core';
import { withUniqueRuleNotes } from '@objectstack/metadata-protocol';
// [#9960] The uninstall seam's DECLARED shapes, from the same producer and for
// the same reason as the predicate above: this door reached `deletePackage`
// through `protocol` and routinely sent two keys — `organizationId`
// and `keepData` — that the since-removed REST twin's own option type (#14503)
// could not even
// express. One statement of the contract, imported by both doors.
import type { DeletePackageRequest, DeletePackageResponse } from '@objectstack/metadata-protocol';
// [#22090] The stored-member half of `POST /packages/:id/revert`, typed from
// the producer's method — see `revertStoredPackage` on the handle below.
import type { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
// [#13598] The DECLARED protocol contracts this domain's request literals are
// compiled against. Imported, never restated: a second hand-written
// `saveMetaItem(…)` signature here would silently drift from the one the spec
// declares and `ObjectStackProtocolImplementation` states it `implements` —
// which is the whole reason `PackagesDomainProtocol` below is `Pick`ed rather
// than written out. Same move `domains/mcp.ts` makes for its merged-read seam.
import type { MetadataProtocol, PackageProtocol } from '@objectstack/spec/api';
// [#8443] ADR-0112's disclosure rule (#8086 / #8136 / #8333), and the DECLARED
// 422 that keeps the one quotable population quotable. Both imported from the
// producer for the reason the line above is: this door's seed-apply fallback is
// a second copy of `metadata-protocol`'s `applySeedBodies`, and a second
// private restatement of "when may a caught sentence be quoted" is where the
// two copies start answering differently.
import { clientFacingFailureText, seedAppliedLanded, seedLoadPartialWrites, seedRequestValidationError } from '@objectstack/metadata-protocol';
import type { SeedAppliedLandedParsed } from '@objectstack/spec/api';
// [#15591] The DECLARED removal of our OWN read-time annotations, imported
// from the list that defines them (`METADATA_READ_DECORATIONS`) rather than
// re-spelled here. `applyPublishedSeeds` below re-parses a SERVED document, and
// `spec/kernel/metadata-read-decorations.ts` states the rule this door was
// missing: "a served body is NOT a valid input to the schema that produced it
// until these are removed". Same helper, same reason, as the three consumers
// that already call it — the dataset query in `rest-server.ts`, the cold-boot
// flow bind in `service-automation`, and `saveMetaItem`'s verbatim persist.
import { stripReadDecorations } from '@objectstack/spec/kernel';
// [#19120 / #19417] The DECLARED grammar of TWO manifest keys, asked BY
// REFERENCE at the install door below. `ManifestSchema.shape.version` and
// `ManifestSchema.shape.id` are the very field schemas
// `PackageInstallRequestSchema` binds through `manifest: ManifestSchema` — not
// copies of them. ⛔ A hand-written semver regex here would be a SECOND grammar
// for the version key on this one surface: the `PATCH /packages/:id` door
// further down judges the same key and keeps no copy of its own either — it
// references `SEMVER_2_0_0_VERSION_PATTERN`, the same constant
// `ManifestSchema`'s own `version` field references (`@objectstack/spec`
// `kernel/version-grammar.ts`). Both doors therefore read ONE declaration, and
// a change to that declaration reaches both of them with no edit to this file.
// The same holds for the id — `MANIFEST_ID_PATTERN` is declared ONCE in
// `kernel/manifest.zod.ts` and shared with `PackageSchema.manifestId`, so ⛔ no
// reverse-domain regex is spelled here either.
//
// `manifestIdRefusal` is imported for exactly one limb: the fallback when a
// failed parse somehow carries no issue. Even that limb then prints the
// DECLARATION's own sentence rather than a second one invented here.
import { ManifestSchema, SEMVER_2_0_0_VERSION_PATTERN, manifestIdRefusal } from '@objectstack/spec/kernel';
// [#17672] The repo's ONE message for a single-valued query parameter supplied
// more than once, from the module whose header is the authority on the rule
// (`packages/rest/src/query-multiplicity.ts`). Imported, never restated: this
// door carried its own sentence for the identical condition, which is the drift
// that module's header forbids — and what stopped #17668 from importing it was
// reachability alone, which this card closes.
// ⛔ The gate beside it (`refuseRepeatedQueryParams`) is NOT what a dispatcher
// domain calls: it writes the bare `{ error: { code, message } }` body onto a
// `res`, and every error body on this surface is `deps.error`'s. See the
// `@objectstack/rest` barrel entry that publishes the pair.
// [#26713] …and its recognition sibling, the one sentence for a query
// parameter a door does not read (`packages/rest/src/query-allowlist.ts`),
// asked by every write door (`refusePackageWriteDoorQuery`, #26857).
import { repeatedQueryParamMessage, unknownQueryParamRefusalMessage } from '@objectstack/rest';
// [ADR-0161 K4, guard one] The `/meta` type-level write admission, asked by the
// package verbs that reach a `knowledge_source` (`refuseKnowledgeSourcePackageWrite`).
import { metaTypeWriteRefusal } from '@objectstack/rest';
// The body of every package answer, and what a served package keeps when it is
// saved over the same version (`packages/rest/src/package-answer.ts`).
import { createPackageAnswer, manifestKeepingWithheld } from '@objectstack/rest';
import { metaItemReadGateSources, type MetaDomainProtocol } from './meta.js';
// [commit 0862063ba] The repo's ONE coercion for a query parameter its schema declares
// `z.boolean()`, from the module whose header is the authority on the rule
// (`packages/runtime/src/query-param.ts`). Imported, never restated: the list
// door's `enabled` is declared `z.boolean().optional()` — character for
// character the shape `ListNotificationsRequestSchema.read` carries — and that
// door reads it with this same parser. A hand-written `=== 'true'` here would
// be a second dialect for one declared type, which is precisely the `?read=1`
// defect (#6928) this module exists to stop anyone writing again.
import { parseBooleanParam } from '../query-param.js';
import { setPackageDisabled } from '../package-state-store.js';
// [#30962] The host seam for the same state: a store a host registers as the
// `package-state-store` service replaces the file at every door below.
import { asPackageStateStore, PACKAGE_STATE_STORE_SERVICE, PACKAGE_STATE_UNINSTALL_CLEANUP } from '../package-state-host-store.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import { refuseMultiReplicaPackageChange } from '../multi-replica-package-refusal.js';
import { announceMovedPositions, type MoveInAnswer } from './package-move-in-announce.js';
import { answerPackageSummaries, type ListedPackageRow, type StampServedVerdicts } from './package-summary-read.js';
import {
    declaredPicklistExtensionsOf, PACKAGE_EXPORT_PLAIN_KEYS, readContentBesideCollections, readDeclaredManifestKeys,
} from '../package-export-content.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { readDispatchedBody } from '../deferred-request-body.js';
// [#19328] The install door's DECLARED body contract, asked whole at
// `POST /api/v1/packages` — the union of the wrapped request and a bare
// manifest — plus each branch by name, which the refusal re-reads to locate a
// failure on the form the caller wrote. All three are the declarations
// `@objectstack/spec` publishes for this door; nothing here restates them.
// Its own line on purpose: the `@objectstack/spec/kernel` import above carries
// the id/version legs' names and is not this import's to share.
import {
    PackageInstallBodySchema,
    PackageInstallManifestSchema,
    PackageInstallRequestSchema,
    PublishPackageDraftsRequestSchema,
    MoveIntoPackageRequestSchema,
    RevertPackageCommitRequestSchema,
    CommitRevertConfirmationDetailsSchema,
} from '@objectstack/spec/api';
// [#28640 ruling ③A] The export names each connector map the served read
// withheld: the declaration of that list, and the redactor that decided it.
import { PackageExportManifestSchema, type PackageExportManifest } from '@objectstack/spec/api';
// [#32455] The declared `outcome` vocabulary the publish-drafts flip is gated on.
import type { PublishPackageDraftsResponse } from '@objectstack/spec/api';
import { getMetadataTypeRedactor } from '@objectstack/spec/kernel';
// [#30379 ruling A] The disable door's dependent-rule scan reads a rule's
// fields with the platform's one member reader, the reader the rule validator
// asks before it refuses a write (`readsRecordColumn`), and judges a hop with
// the spec's one reference arbiter: never a second parser.
import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { referenceTargetOf } from '@objectstack/spec/data';
import { catalogNotImplemented } from './own-door-bridge.js';
import { decodePathSegment } from '../path-segment.js';
// [#40333, ADR-0146 D3] The organization customization package at these doors:
// which row is it (id AND namespace), the `409` of each act it refuses, and its
// ensure door's body refusal.
import {
    ENSURE_ORGANIZATION_CUSTOMIZATION_SEGMENT,
    ensureOrganizationCustomizationBodyRefusal,
    isOrganizationCustomizationPackageIn,
    organizationCustomizationActRefusal,
    refuseOrganizationCustomizationAct,
} from './package-organization-customization.js';
// [ADR-0168 D3.1, R7] A pair's enable, disable or delete moves the default
// visibility served; the objects it moved have their sharing rules reconciled,
// queued behind the answer.
import { reconcileChangedDefaultVisibilities, servedDefaultVisibilities } from './package-sharing-reconcile.js';
import { isOrganizationCustomizationManifest, organizationCustomizationManifestRefusal } from '@objectstack/metadata-core';

/**
 * [#13598] The `protocol` service slot **as this domain reaches it** — one
 * statement of the handle, `Pick`ed from the DECLARED contracts, replacing
 * twelve independent `protocol` seams in this file.
 *
 * ## What was wrong with the seam
 *
 * `deps.resolveService(context, 'protocol')` answers `any`. That is not an
 * oversight — {@link DomainHandlerDeps.resolveService} types its return from
 * `ServiceSlotContracts`, and `protocol` is deliberately left unmapped there
 * ("real services with no written contract, so they keep today's `any` rather
 * than being given a shape here that nothing verifies"). The `any` is honest
 * about the SLOT. What it also did, silently, was hand every request literal
 * downstream of it an unchecked call target: the end state of commit cccbe51bf's ruled pattern —
 * "an undeclared key in a request literal is a compile error" — stopped one
 * seam short here, so a misspelt or undeclared key in these literals compiled.
 *
 * ## Why the type is here and not on the slot
 *
 * Mapping `'protocol'` in `ServiceSlotContracts` would type every consumer at
 * once, but it is a `packages/spec` change that would have to answer for the
 * whole slot — including the seven verbs below that no contract declares at
 * all — and it would state that a filled slot IS a `MetadataProtocol`, whose
 * members are mostly REQUIRED. That is the shape the guards exist to deny (see
 * next paragraph). So the narrowing happens at the consumer, once, exactly as
 * `domains/mcp.ts` narrows the same slot to `Pick<MetadataProtocol,
 * 'getMetaItems'>` for its merged read.
 *
 * ## ⛔ Every member is OPTIONAL, and the runtime guards STAY
 *
 * A host may occupy this slot with a partial object — that is the documented
 * reason the `typeof protocol.<verb> === 'function'` probes exist, and every
 * one of them survives this change unchanged in meaning. `Partial<…>` is what
 * makes the type agree with them instead of contradicting them: tightening the
 * type and then deleting a probe would trade a compile-time improvement for a
 * runtime crash. The type answers "is this key declared?"; the probe answers
 * "did THIS host bring the verb?". Two different questions, both still asked.
 *
 * ## Where the ledger honestly ends
 *
 * The first two groups name shapes someone DECLARES: the spec's
 * `MetadataProtocol` / `PackageProtocol`, and — for `deletePackage` — the
 * producer's own exported request type, already imported here since #9960 for
 * exactly this reason. The last group has no declared request shape anywhere:
 * `@objectstack/metadata-protocol` types those seven verbs inline on the
 * implementation class and exports nothing for them. Writing a structural type
 * for them HERE would be a private restatement that nothing verifies — the
 * thing #9846 retired one file over. So their request keeps `any` and the gap
 * stays visible and greppable: declaring them is producer-side work, not this
 * consumer's to invent. What the entries still buy is the verb name itself —
 * `protocol.rollbackToPackageCommmit` is now a compile error where the `any`
 * handle took any spelling at all.
 */
export type PackagesDomainProtocol =
    Partial<Pick<MetadataProtocol, 'getMetaItem' | 'getMetaItems' | 'getMetaTypes' | 'saveMetaItem'>>
    & Partial<Pick<PackageProtocol, 'installPackage'>>
    & {
        /** Declared by the producer (`@objectstack/metadata-protocol`), #9960. */
        deletePackage?(request: DeletePackageRequest): Promise<DeletePackageResponse>;
        /**
         * [#22090] Typed from the producer's own method signature rather than
         * restated here, so a key this door sends that the producer does not
         * declare is a compile error.
         */
        revertStoredPackage?: ObjectStackProtocolImplementation['revertStoredPackage'];
        /**
         * [ADR-0146 D3] The ensure door of a base's paired `.custom` package,
         * typed from the producer's method signature — its request and answer
         * are the published `EnsureCustomizationPackage*Schema` pair.
         */
        ensureCustomizationPackage?: ObjectStackProtocolImplementation['ensureCustomizationPackage'];
        /**
         * [#40333, ADR-0146 D3] The ensure door of the organization
         * customization package, typed from the producer's method signature —
         * its request and answer are the published
         * `EnsureOrganizationCustomizationPackage*Schema` pair.
         */
        ensureOrganizationCustomizationPackage?: ObjectStackProtocolImplementation['ensureOrganizationCustomizationPackage'];
        /**
         * [#40333] The install primitive with its door-only member
         * (`admitOrganizationCustomization`), typed from the producer's own
         * signature: the install door admits the organization customization
         * package, and the wire's `InstallPackageRequest` never carries it.
         */
        installPackage?: ObjectStackProtocolImplementation['installPackage'];
        /**
         * [#28409] The per-package layer the export reads, typed from the
         * producer's own signature as above.
         */
        getMetaItemsPerPackage?: ObjectStackProtocolImplementation['getMetaItemsPerPackage'];
        /**
         * [#28640 ruling ③A] The by-name execution read the export asks for a
         * DECISION only (which connector maps the served read withheld), typed
         * from the producer's own signature.
         */
        getMetaItemForExecution?: ObjectStackProtocolImplementation['getMetaItemForExecution'];
        /**
         * [ADR-0161 K4, guard one] The pending-draft listing the knowledge
         * source gate reads, typed from the producer's own signature.
         */
        listDrafts?: ObjectStackProtocolImplementation['listDrafts'];
        /** ⚠️ Undeclared request shapes — see "Where the ledger honestly ends". */
        publishPackageDrafts?(request: any): Promise<any>;
        discardPackageDrafts?(request: any): Promise<any>;
        listCommits?(request: any): Promise<any>;
        revertCommit?(request: any): Promise<any>;
        rollbackToPackageCommit?(request: any): Promise<any>;
        moveIntoPackage?(request: { targetPackageId: string; items: ReadonlyArray<{ type: string; name: string; member?: string }>; dryRun?: boolean; actor?: string }): Promise<unknown>;
        duplicatePackage?(request: any): Promise<any>;
        updatePackage?(request: any): Promise<any>;
        /**
         * [#28411] The served overrides of a base's items, typed from the
         * producer's own signature.
         */
        listServedOverrides?: ObjectStackProtocolImplementation['listServedOverrides'];
    };

/**
 * [#13598] Resolve the `protocol` slot as {@link PackagesDomainProtocol}.
 *
 * THE one narrowing point for this file. `resolveService` answers `any` for
 * this name, so the widening happens here and nowhere else — every call site
 * downstream holds a typed handle, and a thirteenth call site added next month
 * gets the type by construction rather than by remembering to write one.
 *
 * ⛔ Not a guard and not a replacement for one: it neither probes for verbs nor
 * rejects a partial host. `undefined` still means "no protocol service", and
 * each caller still asks its own `typeof …=== 'function'` capability question.
 */
async function resolveProtocol(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<PackagesDomainProtocol | undefined> {
    return await deps.resolveService(context, 'protocol');
}

export function createPackagesDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: '/packages',
        handler: (req, context) =>
            handlePackagesRequest(deps, req.path.substring(9), req.method, req.body, req.query, context),
    };
}

/**
 * ADR-0066 D1 WRITE gate for the `/packages` domain (#7033 / #7023).
 *
 * Every state-changing package route — install, enable/disable, publish,
 * publish-drafts, discard-drafts, the ADR-0067 commit revert / rollback /
 * revert family, move-in, duplicate, manifest PATCH and DELETE — demands
 * the same `manage_metadata` capability the sibling `/meta` writes carry:
 * #6603 gated the REST `PUT /meta/:type/:name` and #7019 its dispatcher
 * transport, and `POST /meta/_migrate-stored` gates on the same key. Promoting
 * a whole package's drafts to active, discarding them, deleting the package or
 * rolling it back are metadata-authoring writes of the same class, so they
 * carry the same capability. (The reason `manage_metadata` and not the D4 read
 * set: this is ADR-0066 D1's authoring capability; the maintainer's 2026-08-09
 * ruling — "whoever can write schema is who may manage packages" — mirrors
 * #6603's judgement verbatim. #7020 tracks whether the two sets should align.)
 *
 * Returns a 403 result to short-circuit on, or `null` to proceed. Engine
 * self-invocation (`isSystem`, never settable from the wire) bypasses, exactly
 * as the migrate-stored gate does. Callers MUST run this BEFORE resolving the
 * protocol/metadata service AND before mutating the registry, so (a) an
 * unauthorized caller cannot use the 501-vs-200 answer to fingerprint which
 * primitives the deployment supports, and (b) nothing is written or deleted
 * before the refusal — "delete first, refuse second" is the worst shape here.
 */
/**
 * The fields an installed-package RECORD is declared to carry
 * (`InstalledPackageSchema`, `@objectstack/spec/kernel` — that schema is the
 * authority; this list mirrors it and is deliberately not derived from it, so
 * adding a field to the schema is a decision to publish it here, not an
 * automatic one).
 */
const INSTALLED_PACKAGE_RESPONSE_FIELDS = [
    'manifest',
    // [#23972] The origin the registering door stamped on the row — read off
    // the record as-is, ⛔ never derived here from `writable` or a second list.
    'source',
    'status',
    'enabled',
    'installedAt',
    'updatedAt',
    'installedVersion',
    'previousVersion',
    'statusChangedAt',
    'errorMessage',
    // `settings` is declared and not answered: an open record, where no schema
    // says which value is a credential (`package-manifest-redaction.ts`).
    'upgradeHistory',
    'registeredNamespaces',
    // `defaultDatasourceNotFollowed` is declared and not on the record: {@link withPlacementAnswer}.
] as const;

/**
 * Project a registry item onto the declared record fields before it goes on the
 * wire — the second half of the `500 Converting circular structure to JSON`
 * repair, and defence in depth rather than the fix.
 *
 * The fix is at the PRODUCER: `SchemaRegistry.installPackage` now stores a
 * serializable projection of the manifest, so this door has nothing
 * unserializable to hand out. What this adds is the failure MODE for the next
 * time: an undeclared member appearing on the registry item — a live handle, a
 * back-reference — degrades to a field this response never mentions, instead of
 * failing the whole read with a 500. `{ ...pkg }` had the opposite property:
 * ONE bad member on ONE package took out the entire list for every caller,
 * which is exactly how a stock showcase boot answered 500 on `GET /packages`
 * while Studio asked for it three times per open.
 *
 * Undefined fields are omitted rather than serialised as explicit `undefined`,
 * so the response bytes are unchanged for every record that was already fine.
 */
function toPackageResponse(pkg: unknown): unknown {
    if (pkg === null || typeof pkg !== 'object') return pkg;
    const src = pkg as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const field of INSTALLED_PACKAGE_RESPONSE_FIELDS) {
        if (src[field] !== undefined) out[field] = src[field];
    }
    return out;
}

/**
 * This request's package answer: the one function (`createPackageAnswer`,
 * `@objectstack/rest`) every door of this domain that answers a package or its
 * export hands the body to, and the `/meta/package` reads run too. ⛔ No door
 * here puts a registry record or an assembled manifest on the wire without it;
 * `package-answer-doors.test.ts` lists the doors.
 */
async function packageAnswerFor(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<ReturnType<typeof createPackageAnswer>> {
    const protocol = await resolveProtocol(deps, context).catch(() => undefined);
    return createPackageAnswer(metaItemReadGateSources(deps, context, protocol as MetaDomainProtocol | undefined));
}

/** One installed-package record as this caller is answered it: {@link toPackageResponse}, then {@link packageAnswerFor}. */
async function servedPackage(deps: DomainHandlerDeps, context: HttpProtocolContext, pkg: unknown): Promise<any> {
    return withPlacementAnswer(await deps.getObjectQL(context), context, await (await packageAnswerFor(deps, context))(toPackageResponse(pkg)));
}

/**
 * `defaultDatasourceNotFollowed`, answered to a deployment administrator: the
 * `PLATFORM_ADMIN` rung, the reading of the activation gate
 * (`./activation-gate.ts`). ⛔ Nobody else is answered it, and no other door
 * has it: the engine keeps it off the package's record
 * (`packages/objectql/src/package-datasource-placement.ts`).
 */
function withPlacementAnswer(engine: unknown, context: HttpProtocolContext, row: any): any {
    if ((context?.executionContext as { posture?: unknown } | undefined)?.posture !== 'PLATFORM_ADMIN') return row;
    const placement = (engine as Record<symbol, any> | null | undefined)?.[Symbol.for('objectstack.objectql.packageDatasourcePlacement')];
    const notFollowed = placement?.notFollowed(row?.manifest?.id);
    return notFollowed === undefined ? row : { ...row, defaultDatasourceNotFollowed: notFollowed };
}

function requireManageMetadata(deps: DomainHandlerDeps, context: HttpProtocolContext): HttpDispatcherResult | null {
    const ec: any = context?.executionContext;
    if (!ec?.isSystem && !new Set<string>(ec?.systemPermissions ?? []).has('manage_metadata')) {
        return {
            handled: true,
            response: deps.error('Managing packages requires the `manage_metadata` capability.', 403),
        };
    }
    return null;
}

/** The governed type {@link refuseKnowledgeSourcePackageWrite} asks about. */
const KNOWLEDGE_SOURCE_PACKAGE_TYPE = 'knowledge_source';

/**
 * Where a package can hold a knowledge source, for {@link refuseKnowledgeSourcePackageWrite}:
 *
 *  - `drafts`: its pending drafts;
 *  - `items`: the items it holds, as the per-package layer lists them;
 *  - `history`: its commit timeline, read by the verbs that rewrite items from
 *    it. The per-commit revert reads the one commit named (`commitId`), the
 *    rollback every commit.
 */
type KnowledgeSourcePackageReach = 'drafts' | 'items' | 'history';

/**
 * [ADR-0161 K4, guard one, at the package doors] A write to a package that
 * holds a `knowledge_source` asks `manage_knowledge_sources` beside
 * `manage_metadata`, as the `/meta` doors do for one item.
 *
 * The package doors act on many items at once: publish-drafts makes every
 * pending draft live, discard-drafts and revert drop them, the commit revert
 * and the rollback rewrite items from the timeline, duplicate copies a
 * package's items into a new one, move-in binds loose items to it, and enable,
 * disable and delete decide whether its items are served at all. Where one of
 * those items is a knowledge source the verb does to it what a `/meta` write
 * would. So the rule is stated on the package and is the same at every door
 * that writes an existing package: one that holds a knowledge source is
 * written by a holder of the capability that write asks
 * (`metaTypeWriteRefusal`, the one decision).
 *
 * Asked right after {@link requireManageMetadata} and the wall, and before
 * anything is written. A holder of the capability, and the engine's own call
 * (`isSystem`), are answered without a read. For anyone else the package is
 * read ({@link KnowledgeSourcePackageReach}); one that holds no knowledge
 * source is untouched by this gate, so the doors behave as before for it.
 *
 * Fail direction: closed. A read that throws refuses the verb `503`; nothing
 * was changed. A protocol with no such listing cannot hold the items the
 * listing would name, so an absent member is not a refusal: it is the
 * capability probe every door of this file already asks.
 *
 * Not asked by the install door (`POST /packages`): a packaged source arrives
 * by that door's own admission, as ADR-0161 K4 leaves it. Not asked by the
 * ensure-customization door either: it writes nothing of the package its path
 * names, and the pair it creates is empty.
 */
async function refuseKnowledgeSourcePackageWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    input: {
        packageId: string;
        /** The refused write, as the message names it, e.g. `Deleting package "x"`. */
        action: string;
        reach: readonly KnowledgeSourcePackageReach[];
        /** With `history`: the one commit the verb reverts. Absent: the whole timeline. */
        commitId?: string;
    },
): Promise<HttpDispatcherResult | null> {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return null;
    const refusal = metaTypeWriteRefusal('POST', KNOWLEDGE_SOURCE_PACKAGE_TYPE, ec);
    if (!refusal) return null;

    const { packageId, action } = input;
    let found: string | undefined;
    try {
        const protocol = await resolveProtocol(deps, context);
        found = await knowledgeSourceInPackageReach(protocol, input);
    } catch (e) {
        return {
            handled: true,
            response: deps.error(
                `${action} is refused: whether package "${packageId}" holds a knowledge source could not be read `
                + `(${clientFacingFailureText(e, 'the listing failed')}), and a change that reaches one requires the `
                + '`manage_knowledge_sources` capability. Nothing was changed; try again.',
                503,
            ),
        };
    }
    if (found === undefined) return null;
    return {
        handled: true,
        response: deps.error(
            `${action} is refused: package "${packageId}" holds ${found}, and creating, changing or removing a `
            + 'knowledge source requires the `manage_knowledge_sources` capability beside `manage_metadata`. '
            + 'Nothing was changed. Ask someone who holds that capability to do this.',
            refusal.status,
        ),
    };
}

/** The metadata store objects the knowledge-source listings read. */
const KNOWLEDGE_SOURCE_ITEM_STORE = 'sys_metadata';
const KNOWLEDGE_SOURCE_HISTORY_STORE = 'sys_metadata_commit';

/**
 * Whether a listing failed because this host has no metadata store to list:
 * the store's table was never created (`isMissingTableError`, the predicate the
 * protocol's own overlay reads use), or the engine holds no such object
 * (`OBJECT_NOT_FOUND` carrying the store's own name). A store that does not
 * exist holds no draft, item or commit, so the listing's answer is "none" and
 * the door goes on as it does on that host today.
 *
 * Conservative in the direction the protocol's rule is: only those two
 * positively identified shapes read as absent. Every other failure is a
 * listing that could not be read, and the gate refuses.
 */
function knowledgeSourceStoreIsAbsent(error: unknown, store: string): boolean {
    if (isMissingTableError(error, store)) return true;
    for (let node: any = error, depth = 0; node !== null && typeof node === 'object' && depth < 8; node = node.cause, depth += 1) {
        if (node.code === 'OBJECT_NOT_FOUND' && node.object === store) return true;
    }
    return false;
}

/**
 * The knowledge sources a package holds, read from the per-package layer
 * (`getMetaItemsPerPackage`): the package's own items, never another
 * package's item served under the same name. A protocol with no such layer,
 * and a host with no metadata store ({@link knowledgeSourceStoreIsAbsent}),
 * answer none. Throws when the listing throws for any other reason.
 */
async function packageKnowledgeSourceItems(protocol: PackagesDomainProtocol, packageId: string): Promise<any[]> {
    if (typeof protocol.getMetaItemsPerPackage !== 'function') return [];
    try {
        const listed: any = await protocol.getMetaItemsPerPackage({ type: KNOWLEDGE_SOURCE_PACKAGE_TYPE, packageId });
        return Array.isArray(listed?.items) ? listed.items : [];
    } catch (e) {
        if (knowledgeSourceStoreIsAbsent(e, KNOWLEDGE_SOURCE_ITEM_STORE)) return [];
        throw e;
    }
}

/**
 * The first knowledge source a verb's reach holds, as a phrase the refusal
 * can name, or `undefined` when the reach holds none. Throws when a listing
 * throws; the gate refuses then.
 */
async function knowledgeSourceInPackageReach(
    protocol: PackagesDomainProtocol | undefined,
    input: { packageId: string; reach: readonly KnowledgeSourcePackageReach[]; commitId?: string },
): Promise<string | undefined> {
    if (!protocol) return undefined;
    const { packageId, reach } = input;
    const isKnowledgeSource = (type: unknown): boolean =>
        typeof type === 'string' && (PLURAL_TO_SINGULAR[type] ?? type) === KNOWLEDGE_SOURCE_PACKAGE_TYPE;
    const named = (name: unknown): string => (typeof name === 'string' && name ? ` "${name}"` : '');

    if (reach.includes('drafts') && typeof protocol.listDrafts === 'function') {
        let drafts: Array<{ type: string; name: string }> = [];
        try {
            drafts = (await protocol.listDrafts({ packageId, type: KNOWLEDGE_SOURCE_PACKAGE_TYPE }))?.drafts ?? [];
        } catch (e: any) {
            // `INVALID_REQUEST` is the listing's own answer for an id no
            // installed package and no draft carries: there is nothing pending
            // to reach, and the door answers that id as it always has. A host
            // with no metadata store holds no draft either.
            if (e?.code !== 'INVALID_REQUEST' && !knowledgeSourceStoreIsAbsent(e, KNOWLEDGE_SOURCE_ITEM_STORE)) throw e;
        }
        const draft = drafts.find((d) => isKnowledgeSource(d?.type));
        if (draft) return `a pending draft of the knowledge source${named(draft.name)}`;
    }
    if (reach.includes('items')) {
        const items = await packageKnowledgeSourceItems(protocol, packageId);
        if (items.length > 0) return `the knowledge source${named(items[0]?.name)}`;
    }
    if (reach.includes('history') && typeof protocol.listCommits === 'function') {
        let commits: any[] = [];
        try {
            commits = (await protocol.listCommits({ packageId })) ?? [];
        } catch (e) {
            if (!knowledgeSourceStoreIsAbsent(e, KNOWLEDGE_SOURCE_HISTORY_STORE)) throw e;
        }
        const one = input.commitId === undefined ? undefined : commits.find((c) => c?.id === input.commitId);
        // A named commit the timeline lists is judged alone; one it does not
        // list, and the rollback, are judged on the whole timeline.
        for (const commit of one ? [one] : commits) {
            const item = (Array.isArray(commit?.items) ? commit.items : []).find((i: any) => isKnowledgeSource(i?.type));
            if (item) return `the knowledge source${named(item.name)} in its commit history`;
        }
    }
    return undefined;
}

/**
 * [ADR-0161 K4, guard two, at the duplicate door] A duplicate saves each of
 * the source package's knowledge sources again, in the copy, and the caller
 * is the author of every one of them. So each is admitted for that caller
 * before anything is copied, by the predicate the `/meta` save asks
 * (`authoredKnowledgeSourceRefusal`): the caller must themselves be allowed to
 * search what the source indexes. The first source refused refuses the whole
 * duplicate with the predicate's own status and sentence, worded for this
 * door (`door: 'duplicate'`: duplicate the package again); nothing was copied,
 * which the prefix says once.
 *
 * Asked of every caller but the engine's own call, a holder of
 * `manage_knowledge_sources` included: the capability says who may author a
 * source, and this says what a given author may index.
 *
 * The item is judged as the source package holds it. The copy renames the
 * package's objects, and the renamed object carries the same fields, so the
 * source's own object is the one whose rules the caller can be asked about
 * before the copy exists.
 *
 * Where no knowledge service is registered the predicate answers nothing
 * for this door (ADR-0161 K8, the dated note of 2026-12-03): nothing on that
 * deployment can answer the service's verdict (the caller's permission, the
 * adapter, the retrieval mode), so the sources are copied unserved, as
 * they are in the package they are copied from. The capability gate ahead of
 * this one is still asked there. A knowledge service that is registered and
 * serves no instance in the request's scope, or cannot be resolved, refuses
 * as before.
 *
 * Fail direction: closed, as the predicate's is. A listing that throws
 * refuses `503`; a protocol with no per-package listing holds nothing to
 * judge.
 */
async function refuseDuplicatedKnowledgeSources(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    protocol: PackagesDomainProtocol,
    packageId: string,
): Promise<HttpDispatcherResult | null> {
    const ec: any = context?.executionContext;
    if (ec?.isSystem) return null;
    const action = `Duplicating package "${packageId}"`;
    let items: any[] = [];
    try {
        items = await packageKnowledgeSourceItems(protocol, packageId);
    } catch (e) {
        return {
            handled: true,
            response: deps.error(
                `${action} is refused: the knowledge sources of the package could not be read `
                + `(${clientFacingFailureText(e, 'the listing failed')}), and each one a duplicate copies is admitted for `
                + 'the caller first. Nothing was copied; try again.',
                503,
            ),
        };
    }
    for (const item of items) {
        const refused = await authoredKnowledgeSourceRefusal({
            type: KNOWLEDGE_SOURCE_PACKAGE_TYPE,
            item,
            executionContext: ec,
            resolveKnowledgeService: () => resolveKnowledgeServiceForSave(deps, context),
            // This door's caller is told to duplicate the package again; the
            // prefix below says once that nothing was copied.
            door: 'duplicate',
        });
        if (refused) {
            return {
                handled: true,
                response: deps.error(`${action} is refused, and nothing was copied. ${refused.message}`, refused.status),
            };
        }
    }
    return null;
}

/**
 * The actor a package write door records (ADR-0146 D1): the user id of the
 * execution context this request was authorized as — the same context
 * {@link requireManageMetadata} judged a few lines earlier — or `undefined`
 * when the caller carries none, so the protocol's no-actor default (a `NULL`
 * `recorded_by`) applies and a machine write is never stamped with a person.
 *
 * Never the request body: a body `actor` let any caller holding
 * `manage_metadata` record any name as the one who changed a package. This is
 * the rule `RestServer.resolveMetaWriteActor` holds for the `/meta` write
 * doors, so attribution cannot drift from authorization. [#28414] Every
 * package door that stamps history or a commit reads it: `publish-drafts`
 * (and its app re-save), `discard-drafts`, `commits/:commitId/revert`,
 * `rollback`, `move-in` and `duplicate`, and [#31023] the package
 * `DELETE`, whose verb credits each metadata delete. On every door but
 * `move-in` a body `actor` is ignored, not refused, so a client still sending
 * one keeps working and is recorded as itself; `move-in`'s body is strict
 * (`MoveIntoPackageRequestSchema`), so a body `actor` there answers 400 and
 * nothing moves. No caller acts on behalf of another identity through these doors
 * (measured: the console and the SDK send none, the CLI calls none); one that
 * must is served server-side by calling the protocol with its own `actor`.
 */
function resolvePackageWriteActor(context: HttpProtocolContext | undefined): string | undefined {
    const userId: unknown = (context?.executionContext as { userId?: unknown } | undefined)?.userId;
    return typeof userId === 'string' && userId ? userId : undefined;
}

/**
 * ADR-0106 D4 READ gate for the `/packages` domain (#7033 / #7023).
 *
 * Package reads disclose authored metadata — the `GET /packages` id
 * ENUMERATION face (the first step of the survey's attack chain), the
 * `GET /packages/:id` detail and the `GET /packages/:id/export` whole-package
 * export (27 metadata types) — so each requires one of the two "builder"
 * capabilities the object-schema mask exempts
 * read-only ({@link OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES} =
 * `studio.access` / `setup.access`), or `isSystem`. The read cohort is not the
 * write cohort: an `organization_admin` holding `setup.access` (but not
 * `manage_metadata`) may inspect a package yet not publish or delete it, and a
 * write-only caller holding `manage_metadata` alone is refused these reads —
 * pinned in `packages-capability-gate.test.ts`, beside this file. (#7020
 * unified the object-schema MASK exemption with the write gate; it did not
 * re-rule this cohort, which is why this site names the read-only half.)
 * [#23546] `GET /packages/:id/commits` left this cohort: the commit trail has
 * its own gate, {@link requireCommitTrailReadCapability}.
 *
 * Returns a 403 result to short-circuit on, or `null` to proceed. Callers MUST
 * run this BEFORE reading, so the answer never leaks the package inventory to a
 * caller outside the cohort.
 */
function requireReadCapability(deps: DomainHandlerDeps, context: HttpProtocolContext): HttpDispatcherResult | null {
    const ec: any = context?.executionContext;
    const held = new Set<string>(ec?.systemPermissions ?? []);
    if (!ec?.isSystem && !OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES.some((c) => held.has(c))) {
        return {
            handled: true,
            response: deps.error('Reading packages requires the `studio.access` or `setup.access` capability.', 403),
        };
    }
    return null;
}

/**
 * [#23546] The READ gate of `GET /packages/:id/commits` alone — a package's
 * commit trail (ADR-0067), read from `sys_metadata_commit`.
 *
 * It admits `studio.access` or `isSystem`. That is the data door's rule on the
 * same table (`requiredPermissions: ['studio.access']`, ADR-0131 D7), and the
 * `/meta` trail doors' rule (`GET /meta/:type/:name/history`, `/audit` and
 * `/diff` in `RestServer`).
 *
 * `setup.access` is left out on purpose. Organization administrators hold it,
 * and under a wall it handed each organization's administrator every
 * package's commit trail: who published what, and when. No organization
 * authors that trail (ADR-0131 C5).
 *
 * `manage_metadata` is not admitted either. This door's read cohort never
 * admitted it, and narrowing a door does not widen it. The other three reads
 * (`GET /packages`, `/packages/:id` and `/export`) keep
 * {@link requireReadCapability}. Pinned in `packages-capability-gate.test.ts`,
 * beside this file.
 *
 * Returns a 403 result to short-circuit on, or `null` to proceed. It runs
 * BEFORE the protocol is resolved, as the read gate does.
 */
function requireCommitTrailReadCapability(deps: DomainHandlerDeps, context: HttpProtocolContext): HttpDispatcherResult | null {
    const ec: any = context?.executionContext;
    const held = new Set<string>(ec?.systemPermissions ?? []);
    if (!ec?.isSystem && !held.has('studio.access')) {
        return {
            handled: true,
            response: deps.error(
                'Reading a package\'s commit history requires the `studio.access` capability; '
                + '`setup.access`, which organization administrators hold, does not admit it.',
                403,
            ),
        };
    }
    return null;
}

/**
 * ADR-0070 READ-ONLY gate for the destructive `/packages` LIFECYCLE routes
 * (#7560).
 *
 * This is a **second, independent** check from the two gates above, on a
 * different axis, and collapsing the two is what produced the defect. #7033 /
 * PR #7083 decided *who may call* these routes — writes need `manage_metadata`,
 * reads the ADR-0106 D4 set, plus a domain-wide anonymous floor. This decides
 * *what the route may do once the caller is allowed*: an authorized admin could
 * still `PATCH /packages/<platform pkg>/disable` → 200 and
 * `DELETE /packages/<platform pkg>` → 200, and the package really left the
 * running registry listing. One API call took platform functionality out of a
 * live deployment; `DELETE` came back on restart (the packages are code-loaded),
 * `disable` did NOT — {@link setPackageDisabled} persists the disable to
 * `<OS_HOME>/package-state/<env>.<project>.json`, which the registry re-reads at boot, so
 * a disabled platform package stays disabled across restarts.
 *
 * The predicate is {@link isWritablePackage} from `@objectstack/metadata-protocol`
 * — the ADR-0070 rule the authoring path already enforces, referenced rather
 * than re-spelled. The refusal is that path's refusal too: `422` /
 * `WRITABLE_PACKAGE_REQUIRED`, the code registered for exactly this condition
 * ("the package is read-only — provided by code or an installed app"). No new
 * vocabulary is invented here; the sentence is lifecycle-specific because the
 * authoring one ("switch to a writable package in the package selector") names
 * a remedy that makes no sense for a delete.
 *
 * [#22113] `POST /packages/:id/publish` and `POST /packages/:id/revert` ask it
 * too, with the same predicate and refusal: publishing or reverting a code
 * package's shipped items is an authoring write into a read-only package
 * (ADR-0070 D2). Revert asks it only after the protocol's stored-row answer, so
 * a `sys_metadata` row bound to the package keeps its own answer.
 *
 * [#14451] It used to name `POST /packages/:id/duplicate` as the remedy. That
 * sentence sent a caller holding a read-only package at a route which — for
 * exactly the packages this refusal fires on — cannot help: duplicate clones a
 * base's `sys_metadata` rows, a code package owns none, and until {@link
 * requireDuplicableSource} the trip ended in a 200 reporting `copiedCount: 0`
 * (the #14451 measurement). A refusal that prescribes a dead end is worse than
 * one that prescribes nothing.
 *
 * [ADR-0131 D6] For the same reason it no longer names the ADR-0005
 * organization overlay, its remedy after that: the per-organization overlay
 * axis is retired, and a write naming an organization answers `403
 * NOT_OVERRIDABLE`. Its remedy after THAT — save an item under its own name,
 * as environment-level state — is retired too: ADR-0146 D11 closed the
 * package-less write onto a packaged item (`403 NOT_OVERRIDABLE`, naming the
 * base's pair). What a read-only package ships is customized in its paired
 * `<id>.custom` package (ADR-0146 D2/D3), and the two doors name that route
 * in one clause ({@link customizeInPairRemedy}).
 *
 * ⛔ Deliberately NOT caller-sensitive — there is no `isSystem` bypass, unlike
 * {@link requireManageMetadata}. Read-only is a property of the PACKAGE. Engine
 * self-invocation has no business uninstalling a code package over HTTP, and
 * internal teardown calls `registry.uninstallPackage` directly without passing
 * through any of these gates.
 *
 * Callers MUST run this BEFORE mutating — the same "delete first, refuse
 * second is the worst shape here" ordering the write gate records. Returns a
 * refusal result to short-circuit on, or `null` to proceed.
 *
 * A package id that resolves to nothing is treated as WRITABLE, so an unknown
 * id still falls through to the route's own 404 rather than being re-labelled
 * 422 (and so this gate never becomes an existence oracle of its own).
 */
/**
 * [ADR-0131 D3 · D12 items 7–8 · #23231] The walled refusal at the `/packages`
 * write doors: under a wall every organization shares the environment's
 * metadata, and a package is that metadata's unit of authoring, so every
 * package write is the platform operator's.
 *
 * Measured before this refusal (ruling A on #23231, record 6145019463), under
 * `isolated` and `group`: an organization's `manage_metadata` holder (rung
 * `TENANT_ADMIN`) answered `2xx` at all thirteen write doors — create, the
 * manifest `PATCH`, enable, disable, publish, publish-drafts, discard-drafts,
 * revert, rollback, `commits/:commitId/revert`, duplicate, adopt-orphans
 * (since retired; `move-in` took its place and asks the same refusal) and
 * delete — on packages carrying no catalog item, and another organization's
 * member read each change (`wall-environment-metadata-refusal.dogfood.test.ts`).
 * W2 and W3 had refused these doors only when the items a verb acted on
 * included a position, a permission set or a capability (ADR-0131 D3); that
 * reading of the items is gone with the special case.
 *
 * Every write door asks this right after {@link requireManageMetadata} and
 * before anything else is read or written. The decision is
 * {@link walledCatalogWriteVerdict}'s, never restated: admitted under `single`,
 * with no `tenancy` service, for `isSystem` and for the `PLATFORM_ADMIN` rung,
 * so the door then behaves exactly as before; refused for everyone else under a
 * wall, with this domain's `403` (`PERMISSION_DENIED`).
 */
async function refuseWalledCatalogPackageWrite(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    /** The refused write, as the message names it, e.g. `Deleting package "x"`. */
    action: string,
): Promise<HttpDispatcherResult | null> {
    const ec: any = context?.executionContext;
    const verdict = walledCatalogWriteVerdict({
        type: 'package',
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (verdict.allowed) return null;
    return { handled: true, response: deps.error(`${action} is refused. ${verdict.message}`, 403) };
}

/**
 * Whether `registry` can be asked about `id` and answers that it holds no such
 * package — the same `getPackage` lookup `GET /packages/:id`, enable and
 * disable answer their `404` from, so the draft doors cannot disagree with
 * them about which packages exist. An authored package is installed into this
 * registry too (`POST /packages`, and `service-package` at boot), so a Studio
 * app is never "unknown" here.
 *
 * Read by `discard-drafts` and `GET /:id/commits` only AFTER the protocol has
 * answered, and only when that answer is empty: drafts or commits the
 * protocol does hold for an id the registry lacks are still discarded or
 * listed exactly as before. What changes is the one answer that lied — `200`
 * "nothing discarded" / "no commits" for a package that is not there, which an
 * SDK or AI caller cannot tell apart from a real, empty package.
 *
 * [#26708] `publish-drafts` reads it FIRST, before anything is published, and
 * refuses an unknown id whatever drafts are stored under it. Such drafts are
 * bound to a package that does not exist (saved before the save door's
 * named-base rule covered every type), and publishing them served them live,
 * owned by nothing: no manifest, so no namespace and no uninstall or export.
 * They are not migrated or deleted; `discard-drafts` on the same id still
 * removes them.
 *
 * A registry without `getPackage` cannot be asked, so this answers `false`
 * ("no evidence of absence") rather than invent a 404.
 */
function packageIsUnknown(registry: unknown, id: string): boolean {
    const reg = registry as { getPackage?: (id: string) => unknown } | null | undefined;
    if (typeof reg?.getPackage !== 'function') return false;
    return !reg.getPackage(id);
}

/**
 * [#32455] The `publishPackageDrafts` outcomes the ADR-0045 §3 visibility flip
 * of `POST /packages/:id/publish-drafts` may follow: the answers that say
 * nothing was refused. ADR-0067 D2 leaves no room for a flip after a refusal
 * ("no partial visibility flip"), and the flip is a metadata write riding on
 * someone else's success, so it runs only on a success the producer NAMES.
 *
 * - `published` — the drafts landed; the package is live and becomes visible.
 * - `published_unregistered` — the drafts landed exactly as on `published`,
 *   but the runtime registry refused an object among them (#33277), which
 *   `unregistered[]` names. Kept in the list on purpose (contract review of
 *   PR #33528): the drafts are live, the flip concerns the package's apps, and
 *   dropping it would hide the parts that are served while the refused object
 *   stays unserved either way.
 * - `nothing_to_publish` — kept on purpose: for a materialized (additive)
 *   build there are no drafts, and this flip IS the publish (ADR-0045 §3).
 *
 * ⛔ An allow-list, never "anything but `refused`". A refused batch, an
 * `outcome` the declaration does not name, and an answer with no `outcome` at
 * all flip nothing: an app that should have been unhidden stays hidden and a
 * re-run of the idempotent door fixes it, while an app unhidden after a
 * refusal is in every user's launcher at once.
 */
const PUBLISH_OUTCOMES_THAT_FLIP: ReadonlySet<unknown> = new Set<PublishPackageDraftsResponse['outcome']>([
    'published',
    'published_unregistered',
    'nothing_to_publish',
]);

/**
 * [ADR-0146 D2/D3/D11] The customization remedy both read-only refusals below
 * name ({@link requireWritablePackage}, {@link requireDuplicableSource}), in
 * one spelling. A managed package's items are sealed, and what a customer
 * changes is an item of the package's paired `<id>.custom`: the ensure door
 * (`POST /api/v1/packages/:id/ensure-customization`, the pair's one creation
 * path) answers the pair, and a save naming it (`?package=<id>.custom`) lands
 * there — a new item under its own name, or, declaring `overrides: { package,
 * basedOn }`, the replacement of an item the package ships, served at that
 * item's name. The sentence spells the pair, the route and the declaration
 * exactly as the save door's own close does (`packagelessOverlayWriteRefusal`,
 * `@objectstack/metadata-protocol`), so a caller sent here reads the fix that
 * door would name.
 *
 * It replaces the ADR-0131 D6 remedy — "save an item under its own name", an
 * environment-level overlay — which ADR-0146 D11 closed: that package-less
 * save onto a packaged item answers `403 NOT_OVERRIDABLE`, naming the pair. A
 * refusal that prescribes a dead end is worse than one that prescribes
 * nothing (the #14451 lesson above).
 *
 * What the route does NOT promise, measured on the real routes before this
 * sentence was written, and named so the sentence promises no more:
 *   - a type that takes no declared override (`action` until ADR-0146 D9's
 *     conditions land, the security catalog's `permission` / `position` /
 *     `capability`, the code-only types) is refused at the save door naming
 *     the route that type has ("new similar", the switch), and a locked item
 *     `ITEM_LOCKED` naming the lock (ADR-0010 §3.3);
 *   - a package the ensure door cannot pair — a kernel package, no namespace,
 *     a pair namespace another package owns, a version that is not SemVer — is
 *     refused there,
 *     naming why (ADR-0146 D3).
 * Both refusals name their own reason, so the sentence names the door rather
 * than a list of types or package shapes that could drift from them.
 *
 * An id the pair lookup derives no pair for (`pairOf`,
 * `@objectstack/metadata-core`, over the engine registry's installed
 * manifests) gets the sentence without a pair id: the ensure door answers that
 * id with the reason it has none.
 */
function customizeInPairRemedy(id: string, engine: unknown): string {
    const ensure = `POST /api/v1/packages/${id}/ensure-customization`;
    const pair = pairOf(id, installedManifestsOf((engine as { registry?: InstalledPackageSource } | null | undefined)?.registry));
    if (!pair.ok) {
        return `customize what it ships in its paired customization package (ADR-0146 D3): ${ensure} answers `
            + 'that package, or why this one has none.';
    }
    return `customize what it ships in its paired package '${pair.value}' (ADR-0146 D3): ensure it with ${ensure}, `
        + `then save the item there (?package=${pair.value}), declaring overrides: { package: '${id}', basedOn } `
        + `to replace an item '${id}' ships. A type that takes no override, or a locked item, is refused naming its `
        + 'route or the lock; a package that cannot have a pair is refused at that door, naming why.';
}

/**
 * [ADR-0150 D6, child K] The objects a `POST /packages/:id/publish` would make
 * live: those the metadata service holds under the package — the membership
 * `publishPackage` collects (`packageId`, `package`, or the `_packageId`
 * stamp). `[]` when the metadata service cannot list.
 */
async function packageObjectNames(metadataService: unknown, packageId: string): Promise<string[]> {
    const list = (metadataService as { list?: (type: string) => Promise<unknown[]> } | null)?.list;
    if (typeof list !== 'function') return [];
    const objects = await list.call(metadataService, 'object');
    const names: string[] = [];
    for (const item of Array.isArray(objects) ? objects : []) {
        const meta = item as { name?: unknown; packageId?: unknown; package?: unknown; _packageId?: unknown } | null;
        if (!meta || (meta.packageId !== packageId && meta.package !== packageId && meta._packageId !== packageId)) continue;
        if (typeof meta.name === 'string' && meta.name !== '') names.push(meta.name);
    }
    return names;
}

function requireWritablePackage(
    deps: DomainHandlerDeps,
    engine: unknown,
    id: string,
    /** Verb for the message, e.g. `'disable'` / `'delete'`. */
    action: string,
): HttpDispatcherResult | null {
    if (isWritablePackage(engine, id)) return null;
    return {
        handled: true,
        response: deps.error(
            `[writable_package_required] Cannot ${action} package '${id}': it is read-only `
            + `(provided by code or an installed app). Packages the deployment ships are managed by `
            + `the deployment, not over this API — ${action} a package you own, or `
            + customizeInPairRemedy(id, engine),
            422,
            {
                code: 'WRITABLE_PACKAGE_REQUIRED',
                packageId: id,
                docs: 'docs/adr/0070-package-first-authoring.md',
            },
        ),
    };
}

/**
 * [#28117] Whether `id` is a **module of an installed app** — the one kind of
 * read-only package an admin may DISABLE (and only disable) on this server.
 *
 * ## The ruling
 *
 * A suite ships one artifact: its `type: 'app'` package and several
 * `type: 'module'` packages (ADR-0019 D3, ADR-0130 D2/D6). The maintainer
 * ruled plan A for "enable modules in settings": the customer's own admin
 * switches a module off, per environment, and "disabled" has exactly ONE
 * meaning — hidden, refused on the data plane, data kept. Every package of a
 * booted or installed artifact is read-only to {@link isWritablePackage}, so
 * without this reading the disable door refused every suite module.
 *
 * ## The tie
 *
 * Read off the registry ROW, because the row is what both install paths leave
 * behind: a code boot (`AppPlugin` → `manifest.register`) and a marketplace
 * install (`manifest.register(…, { source: 'marketplace' })`) both record the
 * module's `manifest.type` and `manifest.dependencies`, and neither keeps the
 * artifact's own package list past the registration call. So a package is a
 * module of an installed app when:
 *
 *   • its `manifest.type` is `'module'`;
 *   • it DIRECTLY declares (`manifest.dependencies`, ADR-0141 D1) a package
 *     that is installed here and whose `manifest.type` is `'app'`;
 *   • its own `manifest.scope` is not a platform scope
 *     ({@link READ_ONLY_PACKAGE_SCOPES}): a module the platform delivers stays
 *     the platform's, as every platform package does.
 *
 * Everything else answers as before: the app itself, a plugin, a driver, a
 * module that declares no app, or one whose app is not installed.
 *
 * ⛔ A reading at the disable door, never a change to {@link isWritablePackage}:
 * `writable` keeps meaning "may author into", and stays `false` for a module,
 * so edit, publish, revert, delete and overwrite still refuse it
 * (`WRITABLE_PACKAGE_REQUIRED`, ADR-0070 D2). The door asks it through
 * {@link isDisableablePackage}, which the read doors serve as `disableable`.
 */
function isDisableableAppModule(engine: unknown, id: string): boolean {
    const registry = (engine as PackageRowRegistryHost | null | undefined)?.registry;
    if (typeof registry?.getPackage !== 'function') return false;
    const manifest = registry.getPackage(id)?.manifest;
    if (manifest?.type !== 'module') return false;
    if (typeof manifest.scope === 'string' && READ_ONLY_PACKAGE_SCOPES.includes(manifest.scope)) return false;
    return declaredDependencyIds(manifest).some(
        (dependency) => dependency !== id && registry.getPackage!(dependency)?.manifest?.type === 'app',
    );
}

/** The registry slice {@link isDisableableAppModule} reads: one row, by id. */
interface PackageRowRegistryHost {
    registry?: {
        getPackage?(id: string): { manifest?: { type?: unknown; scope?: unknown; dependencies?: unknown } } | undefined;
    };
}

/**
 * [#30962] A host's package-state store refused a write (or its lookup
 * faulted). Raised by {@link writePackageState} only for a HOST store: the
 * file's own failure is rethrown as it is, so the file default's handling
 * stays exactly what it was.
 */
class HostPackageStateRefusal extends Error {
    constructor(readonly packageId: string, cause: unknown) {
        super((cause as Error)?.message ?? String(cause));
        this.name = 'HostPackageStateRefusal';
    }
}

/**
 * [#30962] Write `packageId`'s disabled flag to this environment's package-state
 * store: the host's when one is registered as the `package-state-store`
 * service (`../package-state-host-store.ts`), the file under `OS_HOME`
 * otherwise. Resolved through the CLASSIFIED lookup, so a host store whose
 * factory throws refuses the write instead of reading as "no host store" and
 * landing the write in a file nobody reads.
 */
async function writePackageState(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    packageId: string,
    disabled: boolean,
): Promise<void> {
    let host;
    try {
        host = asPackageStateStore(await deps.resolveServiceOrLoud(context, PACKAGE_STATE_STORE_SERVICE));
    } catch (err) {
        throw new HostPackageStateRefusal(packageId, err);
    }
    if (!host) {
        setPackageDisabled(context?.environmentId, packageId, disabled);
        return;
    }
    try {
        await host.setPackageDisabled(context?.environmentId, packageId, disabled);
    } catch (err) {
        throw new HostPackageStateRefusal(packageId, err);
    }
}

/**
 * [#30962, cloud#3636 ruling acceptance line 1] The enable and disable doors'
 * answer to a host store that refused: nothing changed in memory (the doors
 * write BEFORE they switch the package), so the door says so, and that the
 * same request can be retried, instead of answering a switch the store does
 * not hold. The standard `SERVICE_UNAVAILABLE`: the store, not the request,
 * is what failed.
 */
function hostPackageStateRefused(
    deps: DomainHandlerDeps,
    refusal: HostPackageStateRefusal,
    verb: 'enabled' | 'disabled',
): HttpDispatcherResult {
    return {
        handled: true,
        response: deps.error(
            `Package '${refusal.packageId}' was not ${verb}: the package-state store refused to record it, so `
            + `nothing changed. Retry once the store accepts writes. (${refusal.message})`,
            503,
            { code: 'SERVICE_UNAVAILABLE' },
        ),
    };
}

/**
 * [#30962] {@link writePackageState} for the doors whose package change has
 * ALREADY landed when they write (install, delete): the request is not undone
 * over the state store. A host store's refusal is logged at `error` here, once
 * per failed write, naming what is not durable; the file's failure is rethrown
 * to the caller's existing `warn`, unchanged.
 */
async function writePackageStateAfterChange(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    packageId: string,
    disabled: boolean,
): Promise<void> {
    try {
        await writePackageState(deps, context, packageId, disabled);
    } catch (err) {
        if (!(err instanceof HostPackageStateRefusal)) throw err;
        console.error(
            `[handlePackages] the package-state store refused to record package '${packageId}' as `
            + `${disabled ? 'disabled' : 'enabled'}: this process serves it that way, but the next boot reads the `
            + `store and will not. Switch it again once the store accepts writes. (${err.message})`,
        );
    }
}

/**
 * [#30377] An enable of a disabled package recomputes the roll-up summaries the
 * package adds to other packages' objects by extension (`ObjectQL`'s
 * `onPackageEnabled` listener; the child writes made during the disable
 * recomputed nothing). The enable doors answer once that recompute has
 * settled, so the first read after the answer serves current values. An
 * engine without the member (a test double) answers at once, as before.
 */
async function summaryRefreshSettled(engine: unknown): Promise<void> {
    const host = engine as { summaryRefreshSettled?: () => Promise<void> } | null | undefined;
    if (typeof host?.summaryRefreshSettled === 'function') await host.summaryRefreshSettled();
}

/**
 * [#33302] Announce a package the install door (`POST /packages`) or the
 * enable door (`PATCH /packages/:id/enable`) has just put into service as
 * `metadata:reloaded`, the platform's one post-boot re-sync signal, in the
 * spelling the marketplace install-local door announces a hot install with
 * (`changed: ['app/ID']`, `announceHotInstall` in `@objectstack/cloud-connection`).
 * Every subscriber then re-reads what the package holds without a restart, as
 * it does for that door: `plugin-security` carries the holders of the
 * positions the package renamed (`renamedFrom`), the automation engine
 * re-syncs flows, and the authored hooks, actions and translations re-sync.
 * An install that lands disabled (`enableOnInstall` false, or its switch
 * refused) is announced too; harmless, since every subscriber reads through
 * the registry's disabled filter and so binds nothing of it.
 *
 * [#33527] The two doors that take a package OUT of service announce through
 * here too, in the same spelling the install-local door announces its
 * uninstall with: the disable door (`PATCH /packages/:id/disable`) and the
 * uninstall door (`DELETE /packages/:id`). Measured before they did: a
 * disabled package's record-triggered flow stayed bound in the automation
 * engine and kept running on every matching write until an unrelated reload
 * or a restart, while `GET /meta/flow` no longer listed it; an uninstalled
 * one was withdrawn only by the asynchronous metadata-mutation sync of its
 * deleted rows, after the door had answered. The same re-sync that binds a
 * package's flows withdraws them once the registry no longer serves it.
 *
 * Called only after the registry write has landed, so a subscriber reading the
 * registry finds the package there (a scope of `app/ID` names a package the
 * registry holds NOW), or, for a withdrawal, finds it disabled or gone. Never
 * throws: the registry change is made and answered either way, so a failed
 * re-sync is a FUNCTIONAL degradation, said once at `warn` with the restart
 * that repairs it — the level the publish-drafts door and the install-local
 * door use for the same announce.
 */
async function announcePackageReload(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    id: string,
    door: 'installed' | 'enabled' | 'disabled' | 'uninstalled',
): Promise<void> {
    try {
        await deps.announceKernelEvent(context, 'metadata:reloaded', { changed: [`app/${id}`] });
    } catch (e: any) {
        const kept = door === 'disabled' || door === 'uninstalled'
            ? 'keep serving what they read of it until this process restarts: its record-triggered and scheduled '
                + 'flows stay armed and keep running, and its authored hooks, actions and translations are not '
                + 're-synced.'
            : 'keep their earlier view of it until this process restarts: holders of the positions it renamed stay '
                + 'on the old names, its record-triggered flows do not bind, and its authored hooks, actions and '
                + 'translations are not re-synced.';
        (deps.logger ?? console).warn(
            `[Packages] package '${id}' is ${door}, but the 'metadata:reloaded' announce FAILED — boot-cached consumers `
            + `${kept} Nothing retries this announce; restart the process to rebuild every subscriber from storage. `
            + `Cause: ${e?.message ?? String(e)}`,
        );
    }
}

/**
 * [#28318] The disable door's verdict on `id`: `PATCH /packages/:id/disable`
 * accepts the package (as far as the PACKAGE goes) exactly when this answers
 * `true` — a writable base ({@link isWritablePackage}) or a module of an
 * installed app ({@link isDisableableAppModule}).
 *
 * ONE predicate, asked by both readers: the door, before it switches the
 * package off, and {@link withDisableableVerdict}, which serves the same answer
 * as the row's `disableable` so a client offers Disable only where the door
 * will accept it (#8146: one answer, served by the server). ⛔ Never re-spell
 * the rule at either site. The caller's own permission and a catalog wall are
 * not package facts: the door still asks them, and the verdict does not.
 */
function isDisableablePackage(engine: unknown, id: string | undefined): boolean {
    // [#40333, ADR-0146 D3 merge question 21] The organization customization
    // package is writable and never disabled: the door refuses it `409`, and
    // the row says so.
    if (isOrganizationCustomizationPackageIn(engine, id)) return false;
    return (id !== undefined && isDisableableAppModule(engine, id)) || isWritablePackage(engine, id);
}

/**
 * [#40333, ADR-0146 D3 merge question 21] The uninstall door's verdict on
 * `id`: `DELETE /packages/:id` accepts the package (as far as the PACKAGE
 * goes) exactly when this answers `true` — a writable base
 * ({@link isWritablePackage}) other than the organization customization
 * package, which is writable and never uninstalled. Served as the row's
 * `uninstallable`, so a client offers Delete from it and never from
 * `writable`. ⛔ Never re-spell the rule at either site.
 */
function isUninstallablePackage(engine: unknown, id: string | undefined): boolean {
    return isWritablePackage(engine, id) && !isOrganizationCustomizationPackageIn(engine, id);
}

/**
 * [#30379 ruling A, ADR-0141 Open items 4] The code `PATCH /packages/:id/disable`
 * answers, with `409`, while a validation rule of any enabled package (declared
 * dependent or not, an app's `.custom` pair included) reads a field the package
 * adds through `objectExtensions` ({@link readDisableDependentRules}). [#30999]
 * `DELETE /packages/:id` answers it too, on the same verdict: an uninstall
 * withdraws those fields as a disable withholds them. Registered
 * under `@objectstack/runtime` in `ERROR_CODE_LEDGER` (#30724); asserted by value.
 * The refusal carries the code and a message naming every rule, and no
 * `error.details` beyond the code: a machine-readable shape for the
 * package · object · rule triples would be a `packages/spec` contract first.
 * Held as its wire pair, the shape `check:error-status-conformance` reads.
 */
const PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE = { code: 'PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE', status: 409 } as const;

/**
 * One validation rule a disable would leave reading a field it withholds: the
 * package that serves the rule, the object the rule is declared on, the rule's
 * name, and the withheld fields it reads (`FIELD`, or `REF.FIELD` for a read
 * one hop through a reference field of the rule's object).
 */
export interface DisableDependentRule {
    packageId: string;
    object: string;
    rule: string;
    fields: string[];
}

/**
 * [#31232] The name the dependent-rule verdict is registered under on the
 * protocol's pre-uninstall guard registry (`registerUninstallGuard`).
 */
export const PACKAGE_DEPENDENT_RULES_UNINSTALL_GUARD = 'runtime.package-dependent-rules';

/** The protocols this process registered the dependent-rule guard on — once each. */
const DEPENDENT_RULES_GUARD_REGISTERED = new WeakSet<object>();

/**
 * [#31232] The refusal an uninstall of `packageId` answers while an active
 * validation rule of another enabled package reads a field the package adds
 * through `objectExtensions`: the disable door's verdict
 * ({@link readDisableDependentRules}) and sentence
 * ({@link disableDependentRulesMessage}, in its uninstall form) under an
 * uninstall lead, as the wire pair `409`
 * `PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE`. `undefined` when no rule
 * depends. Pure over `registry`. The one refusal both the uninstall verb's
 * guard and `DELETE /packages/:id` answer.
 */
export function packageUninstallDependentRulesRefusal(
    registry: unknown,
    packageId: string,
): { code: string; status: number; message: string } | undefined {
    const dependents = readDisableDependentRules(registry, packageId);
    if (dependents.length === 0) return undefined;
    return {
        code: PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.code,
        status: PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.status,
        message: disableDependentRulesMessage(`Package '${packageId}' cannot be uninstalled`, dependents, { operation: 'uninstall' }),
    };
}

/**
 * [#31232, ADR-0141 Open items 4] Register, once per kernel, the dependent-rule
 * verdict as a pre-uninstall guard on the protocol
 * ({@link PACKAGE_DEPENDENT_RULES_UNINSTALL_GUARD}, `registerUninstallGuard`),
 * so the uninstall verb itself (`deletePackage`) refuses, before it reads or
 * moves anything, an uninstall that would withdraw a field an active
 * validation rule of another enabled package reads
 * ({@link packageUninstallDependentRulesRefusal}). Once withdrawn, the rule
 * cannot be evaluated and fails closed, so every write to its object would be
 * refused with no package left to re-enable.
 *
 * Through the guard registry because every in-process caller of the verb (a
 * host's own uninstall tool, install-local's pair-install undo, the
 * unmanaged-import rollback) reaches it there, not only the package door:
 * `@objectstack/metadata-protocol` does not know the schema registry's fold the
 * verdict reads, and must not import this package. The mirror of
 * `ensurePackageStateUninstallCleanup`, which registers the after-half.
 *
 * The registry is the engine's, resolved when the guard is asked, as the
 * boot's withheld-field report resolves it. A kernel with no protocol, or a
 * protocol without the guard registry, registers nothing, and its verb
 * uninstalls as before.
 */
export function ensureDependentRulesUninstallGuard(ctx: { getService<T = unknown>(name: string): T }): void {
    let protocol: { registerUninstallGuard?: (name: string, guard: (args: { packageId: string }) => { code: string; status: number; message: string } | undefined) => void } | undefined;
    try { protocol = ctx.getService<any>('protocol'); } catch { return; }
    if (!protocol || typeof protocol.registerUninstallGuard !== 'function') return;
    if (DEPENDENT_RULES_GUARD_REGISTERED.has(protocol)) return;
    DEPENDENT_RULES_GUARD_REGISTERED.add(protocol);
    protocol.registerUninstallGuard(PACKAGE_DEPENDENT_RULES_UNINSTALL_GUARD, ({ packageId }) => {
        let registry: unknown;
        try { registry = ctx.getService<{ registry?: unknown }>('objectql')?.registry; } catch { registry = undefined; }
        return packageUninstallDependentRulesRefusal(registry, packageId);
    });
}

/** The fields one validation rule reads: on its own object, and one hop through a reference field. */
interface RuleFieldReads {
    readonly own: Set<string>;
    readonly hops: Map<string, Set<string>>;
}

/**
 * The CEL source of a rule's predicate slot, or `undefined` when it is not CEL:
 * the dialect is checked, not assumed (a bare string is CEL by the envelope's
 * own default), as the rule validator reads the slot it evaluates.
 */
function celSourceOfRuleSlot(slot: unknown): string | undefined {
    if (typeof slot === 'string') return slot.trim() ? slot : undefined;
    if (!slot || typeof slot !== 'object') return undefined;
    const { dialect, source } = slot as { dialect?: unknown; source?: unknown };
    if (dialect !== undefined && dialect !== 'cel') return undefined;
    return typeof source === 'string' && source.trim() ? source : undefined;
}

/**
 * Fold what `rule` reads into `reads`, at any `conditional` depth.
 *
 *  - A predicate (`script` / `cross_field` `condition`, a `conditional`'s
 *    `when`) is read with `analyzeRelationshipTraversals` (`@objectstack/formula`)
 *    over both roots the evaluator binds, `record` and `previous`: every member
 *    of the root is a read of that column (the rule validator's own reading,
 *    `readsRecordColumn`), and a `record.REF.FIELD` read is also a hop the
 *    engine hydrates from REF's target. A `previous` hop is never hydrated, so
 *    it reads only its own column. A source that does not parse reads nothing
 *    here: such a rule already refuses every write, whatever is enabled.
 *  - A `state_machine` / `format` / `json_schema` rule reads the one `field` it
 *    names. A `cross_field` rule's `fields` list is advisory (only its first
 *    entry labels the violation), so its `condition` is what it reads.
 */
function addRuleFieldReads(rule: unknown, reads: RuleFieldReads, depth: number): void {
    if (!rule || typeof rule !== 'object' || depth > 8) return;
    const r = rule as { type?: unknown; condition?: unknown; when?: unknown; field?: unknown; then?: unknown; otherwise?: unknown };
    const addPredicate = (slot: unknown): void => {
        const source = celSourceOfRuleSlot(slot);
        if (!source) return;
        for (const root of ['record', 'previous'] as const) {
            const analysis = analyzeRelationshipTraversals(source, root);
            if (!analysis) continue;
            for (const field of analysis.bareFields) reads.own.add(field);
            for (const field of analysis.multiHopFields) reads.own.add(field);
            for (const [field, related] of analysis.traversals) {
                reads.own.add(field);
                if (root !== 'record') continue;
                let hop = reads.hops.get(field);
                if (!hop) reads.hops.set(field, (hop = new Set()));
                for (const name of related) hop.add(name);
            }
        }
    };
    if (r.type === 'script' || r.type === 'cross_field') addPredicate(r.condition);
    if ((r.type === 'state_machine' || r.type === 'format' || r.type === 'json_schema') && typeof r.field === 'string') {
        reads.own.add(r.field);
    }
    if (r.type === 'conditional') {
        addPredicate(r.when);
        addRuleFieldReads(r.then, reads, depth + 1);
        addRuleFieldReads(r.otherwise, reads, depth + 1);
    }
}

/** The field names a contribution body declares (`fields` keys holding a definition). */
function declaredFieldNamesOf(body: unknown): string[] {
    const fields = (body as { fields?: unknown } | null | undefined)?.fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return [];
    return Object.keys(fields).filter((name) => {
        const def = (fields as Record<string, unknown>)[name];
        return !!def && typeof def === 'object' && !Array.isArray(def);
    });
}

/** The validation rules a contribution body declares. */
function declaredRulesOf(body: unknown): Array<{ name?: unknown; active?: unknown }> {
    const rules = (body as { validations?: unknown } | null | undefined)?.validations;
    return Array.isArray(rules) ? rules.filter((rule) => !!rule && typeof rule === 'object') : [];
}

/**
 * [#30379 ruling A, ADR-0141 Open items 4] The validation rules that would read
 * a field the disable of `packageId` withholds, while the package that serves
 * each rule stays enabled: any enabled package, declared dependent or not (no
 * `manifest.dependencies` entry is read), an app's `.custom` pair included.
 * `PATCH /packages/:id/disable` refuses while this is
 * not empty: a disabled package's `objectExtensions` fields are withheld from
 * the served object (`SchemaRegistry.resolveObject`), and a rule that reads a
 * field its object no longer serves cannot be evaluated, so every write to that
 * object would be refused for as long as the package stays off.
 *
 * ## What the disable withholds
 *
 * Per object the package extends: the fields its `extend` contributions add
 * that neither the owner's own declaration nor an extension that stays served
 * also declares. The registry's reading of a withheld member
 * (`withholdDisabledExtensions`), asked of the state the disable would leave:
 * the package's own extensions and every already-disabled package's leave the
 * fold; everything else stays.
 *
 * ## Which rules are judged
 *
 * The rules the served object would carry once the disable lands, of every
 * severity, on every object whose owner is enabled and is not the package
 * itself (a disabled owner's object is refused whole, so no write reaches its
 * rules), read off the registry's own fold
 * (`getAllObjects(undefined, { withoutExtensionsOf })`), never re-assembled
 * here:
 *
 *  - ONE rule per name, the copy the fold serves: a later layer's rule replaces
 *    an earlier one of its name (`mergeValidationsByName`);
 *  - with a tenant overlay's `message` and `active` on it (ADR-0029 D9.2a): a
 *    packaged rule the tenant switched off through the overlay is off;
 *  - from the base layer (the tenant overlay when one is registered, the owner
 *    otherwise) and each `extend` contribution of any enabled package other
 *    than this one, declared dependent or not, an app's `<base>.custom` pair
 *    (where tenant-written rules live) included; less the rules the disable
 *    withholds with the fields, which it also takes off a base that carries a
 *    copy of them.
 *
 * Each rule is named after the LAST layer in fold order that declares its name
 * (the layer its text comes from; a tenant overlay by that name). A rule
 * switched off (`active: false`) reads nothing: switching the rule off is one
 * of the remedies the refusal names. Formula fields are not judged: a formula
 * over a withheld field answers `null`, never a refused write.
 *
 * A rule reads a withheld field when it names it on its own object, or names
 * it one hop through a reference field whose target is an object the package
 * extends ({@link addRuleFieldReads}).
 *
 * Ordered by package, object and rule. Empty for a package already disabled
 * (the disable withholds nothing more) and for one that extends nothing.
 *
 * ## On the package entry
 *
 * Exported as `readPackageDisableDependents` from `@objectstack/runtime`, with
 * {@link disableDependentRulesMessage} as `formatPackageDisableDependents`, so
 * a host door that takes a package out of service another way (a control
 * plane's per-install disable, a soft-disable uninstall) asks the scan this
 * door asks and answers the sentence it answers, instead of a second copy of
 * either. Pure over `registry`: it reads the registry and writes nothing, so
 * a host asks it BEFORE its own write, as this door does.
 */
export function readDisableDependentRules(registry: any, packageId: string): DisableDependentRule[] {
    if (typeof registry?.getObjectContributors !== 'function' || typeof registry?.getAllObjects !== 'function') return [];
    const disabled = (id: unknown): boolean =>
        typeof registry.isPackageDisabled === 'function' && registry.isPackageDisabled(id);
    if (disabled(packageId)) return [];

    type Contributor = { packageId?: unknown; ownership?: unknown; definition?: unknown };
    const leaves = (c: Contributor): boolean =>
        c.ownership === 'extend' && (c.packageId === packageId || disabled(c.packageId));

    const names: string[] = [];
    for (const object of registry.getAllObjects() as Array<{ name?: unknown }>) {
        if (typeof object?.name === 'string') names.push(object.name);
    }

    // Object → the fields the disable withholds from it; and the rules the fold
    // takes off its base layer once the disable lands, on every object.
    const withheldFields = new Map<string, Set<string>>();
    const withheldRules = new Map<string, Set<string>>();
    for (const name of names) {
        const contributors = registry.getObjectContributors(name) as Contributor[];
        const own = contributors.filter((c) => c.ownership === 'extend' && c.packageId === packageId);
        const kept = contributors.filter((c) => !leaves(c));
        const keptFields = new Set<string>();
        const keptRules = new Set<string>();
        for (const c of kept) {
            if (c.ownership !== 'own' && c.ownership !== 'extend') continue;
            for (const field of declaredFieldNamesOf(c.definition)) keptFields.add(field);
            for (const rule of declaredRulesOf(c.definition)) if (typeof rule.name === 'string') keptRules.add(rule.name);
        }
        // The fields THIS disable withholds: the package's own additions. A field
        // only an already-disabled package adds is withheld already, whatever
        // this disable does.
        const fields = new Set<string>();
        for (const c of own) {
            for (const field of declaredFieldNamesOf(c.definition)) if (!keptFields.has(field)) fields.add(field);
        }
        // The rules the fold would withhold once the disable lands — every
        // leaving extension's, as the fold takes them off a base that carries them.
        const rules = new Set<string>();
        for (const c of contributors.filter(leaves)) {
            for (const rule of declaredRulesOf(c.definition)) {
                if (typeof rule.name === 'string' && !keptRules.has(rule.name)) rules.add(rule.name);
            }
        }
        if (fields.size > 0) withheldFields.set(name, fields);
        if (rules.size > 0) withheldRules.set(name, rules);
    }
    if (withheldFields.size === 0) return [];

    // [#30379 contract review, must-fix 1] Every object as the served fold will
    // serve it once the disable lands: `getAllObjects`' own fold with this
    // package's `extend` contributions left out (an already-disabled package's
    // are withheld on every fold), so a rule is judged ONCE per name, from the
    // copy that wins (`mergeValidationsByName`), carrying the tenant overlay's
    // `message` and `active` (`tenantRuleSettingsOf` / `withPackagedOwnerRules`).
    // The one step a left-out fold does not take, a disable does: a base that
    // carries a copy of a rule only the leaving extensions add has it taken off
    // (`withoutWithheldMembers`), so those names are dropped below.
    const after = new Map<string, { fields?: Record<string, unknown>; validations?: unknown }>();
    for (const object of registry.getAllObjects(undefined, { withoutExtensionsOf: packageId }) as Array<{ name?: unknown }>) {
        if (typeof object?.name === 'string') after.set(object.name, object as { fields?: Record<string, unknown>; validations?: unknown });
    }

    const dependents: DisableDependentRule[] = [];
    for (const name of names) {
        const contributors = registry.getObjectContributors(name) as Contributor[];
        const owner = contributors.find((c) => c.ownership === 'own');
        if (!owner || owner.packageId === packageId || disabled(owner.packageId)) continue;
        const served = after.get(name);
        if (!served) continue;
        const base = contributors.find((c) => c.ownership === 'overlay') ?? owner;
        const servedFields = served.fields ?? {};
        const ownWithheld = withheldFields.get(name);
        const rulesWithheld = withheldRules.get(name) ?? new Set<string>();

        // The layer each served rule's text comes from: the LAST layer, in fold
        // order (the base, then each kept `extend` contribution), that declares
        // a rule of its name — the copy `mergeValidationsByName` serves.
        const layerOf = new Map<string, Contributor>();
        for (const layer of [base, ...contributors.filter((c) => c.ownership === 'extend' && !leaves(c))]) {
            for (const rule of declaredRulesOf(layer.definition)) {
                if (typeof rule.name === 'string') layerOf.set(rule.name, layer);
            }
        }

        for (const rule of declaredRulesOf(served)) {
            if (rule.active === false || typeof rule.name !== 'string' || rulesWithheld.has(rule.name)) continue;
            const reads: RuleFieldReads = { own: new Set(), hops: new Map() };
            addRuleFieldReads(rule, reads, 0);
            const hit: string[] = [];
            if (ownWithheld) for (const field of reads.own) if (ownWithheld.has(field)) hit.push(field);
            for (const [ref, related] of reads.hops) {
                const target = referenceTargetOf(servedFields[ref]);
                const targetWithheld = target === undefined ? undefined : withheldFields.get(target);
                if (!targetWithheld) continue;
                for (const field of related) if (targetWithheld.has(field)) hit.push(`${ref}.${field}`);
            }
            if (hit.length === 0) continue;
            dependents.push({
                packageId: ruleLayerLabel(layerOf.get(rule.name) ?? base),
                object: name,
                rule: rule.name,
                fields: [...new Set(hit)].sort(),
            });
        }
    }
    return dependents.sort((a, b) => a.packageId.localeCompare(b.packageId)
        || a.object.localeCompare(b.object)
        || a.rule.localeCompare(b.rule));
}

/**
 * The name a served rule's layer goes by in the refusal: its package, or, for
 * a tenant overlay (whose `packageId` is the provenance it was saved under, when
 * there is one), the overlay itself — never a placeholder.
 */
function ruleLayerLabel(layer: { packageId?: unknown; ownership?: unknown }): string {
    const pkg = typeof layer.packageId === 'string' && layer.packageId !== '' ? layer.packageId : undefined;
    if (layer.ownership === 'overlay') return pkg === undefined ? 'tenant overlay' : `tenant overlay of ${pkg}`;
    return pkg ?? (layer.ownership === 'own' ? 'unpackaged object' : 'unpackaged extension');
}

/**
 * The sentence a dependent-rule refusal carries: `lead` (what was refused),
 * then every rule as `package · object · rule (reads FIELD, …)`, then the remedy.
 * Exported as `formatPackageDisableDependents` from `@objectstack/runtime`
 * beside {@link readDisableDependentRules}; a host door answers it with `409`
 * `PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE`, as this door does.
 *
 * [#30999] `operation` names what was refused, so the sentence says what that
 * operation would do and which remedy keeps the field served: a disable
 * (the default) would withhold the fields and is avoided by keeping the
 * package enabled; an uninstall would withdraw them and is avoided by keeping
 * the package installed. The default's bytes are the disable door's, unchanged.
 */
export function disableDependentRulesMessage(
    lead: string,
    dependents: readonly DisableDependentRule[],
    { operation = 'disable' }: { operation?: 'disable' | 'uninstall' } = {},
): string {
    const one = dependents.length === 1;
    const listed = dependents
        .map((d) => `${d.packageId} · ${d.object} · ${d.rule} (reads ${d.fields.join(', ')})`)
        .join('; ');
    const [effect, kept] = operation === 'uninstall'
        ? ['which the uninstall would withdraw', 'or keep the package installed.']
        : ['which the disable would withhold', 'or keep the package enabled.'];
    return `${lead}: ${one
        ? 'an active validation rule reads a field'
        : `${dependents.length} active validation rules read fields`} it adds through objectExtensions, `
        + `${effect} — ${listed}. Switch off or change ${one ? 'that rule' : 'those rules'} first, `
        + kept;
}

/**
 * One validation rule an enable would put into service reading a field that
 * stays withheld: {@link DisableDependentRule}, plus the disabled packages that
 * add the fields it reads (`withheldBy`), whose enable is the other remedy.
 */
export interface EnableDependentRule extends DisableDependentRule {
    withheldBy: string[];
}

/**
 * The rules a served fold carries that read a field the fold withholds, on
 * every object whose owner `isOff` does not name (a disabled owner's object is
 * refused whole, so no write reaches its rules). `served` is the registry's
 * own fold for the state being judged; a field is withheld from an object
 * when the storage fold (`getStorageObject`: every `extend` contribution, a
 * disabled package's included) declares it and `served` does not, which is
 * the registry's own reading of a withheld member, never re-assembled here.
 * Each rule is judged as {@link readDisableDependentRules} judges one: the
 * served copy (one per name, a tenant overlay's `active` on it), its reads by
 * {@link addRuleFieldReads}, named after the last layer in fold order that
 * declares its name.
 */
function readWithheldFieldReaders(
    registry: any,
    served: ReadonlyMap<string, { fields?: Record<string, unknown>; validations?: unknown }>,
    isOff: (packageId: unknown) => boolean,
): EnableDependentRule[] {
    type Contributor = { packageId?: unknown; ownership?: unknown; definition?: unknown };
    const withheldCache = new Map<string, Set<string>>();
    const withheldOf = (object: string): Set<string> => {
        let withheld = withheldCache.get(object);
        if (withheld) return withheld;
        withheld = new Set<string>();
        const storage = registry.getStorageObject(object) as { fields?: Record<string, unknown> } | undefined;
        const servedFields = served.get(object)?.fields ?? {};
        for (const field of Object.keys(storage?.fields ?? {})) if (!(field in servedFields)) withheld.add(field);
        withheldCache.set(object, withheld);
        return withheld;
    };
    /** The disabled packages whose `extend` contributions to `object` add `field`. */
    const addersOf = (object: string, field: string): string[] =>
        (registry.getObjectContributors(object) as Contributor[])
            .filter((c) => c.ownership === 'extend' && isOff(c.packageId) && typeof c.packageId === 'string')
            .filter((c) => declaredFieldNamesOf(c.definition).includes(field))
            .map((c) => c.packageId as string);

    const readers: EnableDependentRule[] = [];
    for (const [name, object] of served) {
        const contributors = registry.getObjectContributors(name) as Contributor[];
        const owner = contributors.find((c) => c.ownership === 'own');
        if (!owner || isOff(owner.packageId)) continue;
        const base = contributors.find((c) => c.ownership === 'overlay') ?? owner;
        const layerOf = new Map<string, Contributor>();
        for (const layer of [base, ...contributors.filter((c) => c.ownership === 'extend' && !isOff(c.packageId))]) {
            for (const rule of declaredRulesOf(layer.definition)) {
                if (typeof rule.name === 'string') layerOf.set(rule.name, layer);
            }
        }
        const servedFields = object.fields ?? {};
        for (const rule of declaredRulesOf(object)) {
            if (rule.active === false || typeof rule.name !== 'string') continue;
            const reads: RuleFieldReads = { own: new Set(), hops: new Map() };
            addRuleFieldReads(rule, reads, 0);
            const hit: string[] = [];
            const withheldBy = new Set<string>();
            const ownWithheld = withheldOf(name);
            for (const field of reads.own) {
                if (!ownWithheld.has(field)) continue;
                hit.push(field);
                for (const adder of addersOf(name, field)) withheldBy.add(adder);
            }
            for (const [ref, related] of reads.hops) {
                const target = referenceTargetOf(servedFields[ref]);
                if (target === undefined || !served.has(target)) continue;
                const targetWithheld = withheldOf(target);
                for (const field of related) {
                    if (!targetWithheld.has(field)) continue;
                    hit.push(`${ref}.${field}`);
                    for (const adder of addersOf(target, field)) withheldBy.add(adder);
                }
            }
            if (hit.length === 0) continue;
            readers.push({
                packageId: ruleLayerLabel(layerOf.get(rule.name) ?? base),
                object: name,
                rule: rule.name,
                fields: [...new Set(hit)].sort(),
                withheldBy: [...withheldBy].sort(),
            });
        }
    }
    return readers;
}

/** Every object of a fold, by name. */
function foldByName(objects: unknown): Map<string, { fields?: Record<string, unknown>; validations?: unknown }> {
    const byName = new Map<string, { fields?: Record<string, unknown>; validations?: unknown }>();
    for (const object of (Array.isArray(objects) ? objects : []) as Array<{ name?: unknown }>) {
        if (typeof object?.name === 'string') byName.set(object.name, object as { fields?: Record<string, unknown>; validations?: unknown });
    }
    return byName;
}

/**
 * [#30756, the mirror of #30379 ruling A] The validation rules the enable of
 * `packageId` would put into service reading a field that stays withheld:
 * `PATCH /packages/:id/enable` (and the install door's `enableOnInstall: true`
 * on an overwrite of a disabled row) refuses while this is not empty, because
 * the rule validator fails closed on a field its object does not serve, so
 * every write to that object would be refused from the moment of the enable.
 *
 * Judged on the fold the enable would leave, the registry's own
 * (`getAllObjects(undefined, { asEnabled })`: this package's `extend`
 * contributions folded in, every other disabled package's withheld), against
 * the fold served now (`getAllObjects()`): a rule counts only when it reads a
 * withheld field AFTER the enable and did not already BEFORE it, so an enable
 * is never refused over a rule it does not bring into service. That covers the
 * package's own `extend` rules (and a rule of its name that replaces a served
 * one), the rules on the objects it owns, which come into service with them
 * (other enabled packages' included), and nothing the tenant switched off
 * through an overlay (`active: false` reads nothing, as on the disable side).
 * A field the package itself adds stops being withheld, so a rule reading it
 * is no dependent.
 *
 * Empty for a package that is not disabled (its enable changes no fold).
 * Ordered by package, object and rule.
 */
function readEnableDependentRules(registry: any, packageId: string): EnableDependentRule[] {
    if (typeof registry?.getObjectContributors !== 'function'
        || typeof registry?.getAllObjects !== 'function'
        || typeof registry?.getStorageObject !== 'function'
        || typeof registry?.isPackageDisabled !== 'function') return [];
    if (!registry.isPackageDisabled(packageId)) return [];
    const offNow = (id: unknown): boolean => registry.isPackageDisabled(id);
    const offAfter = (id: unknown): boolean => id !== packageId && registry.isPackageDisabled(id);

    const after = readWithheldFieldReaders(registry, foldByName(registry.getAllObjects(undefined, { asEnabled: packageId })), offAfter);
    if (after.length === 0) return [];
    const keyOf = (d: DisableDependentRule): string => `${d.object}\u0000${d.rule}\u0000${d.fields.join(',')}`;
    const before = new Set(readWithheldFieldReaders(registry, foldByName(registry.getAllObjects()), offNow).map(keyOf));
    return after
        .filter((d) => !before.has(keyOf(d)))
        .sort((a, b) => a.packageId.localeCompare(b.packageId)
            || a.object.localeCompare(b.object)
            || a.rule.localeCompare(b.rule));
}

/**
 * [#30756] The served state the enable door now refuses to enter, read as it
 * stands: every active rule served right now that reads a field a disabled
 * package withholds, on an object whose owner is enabled. Empty when no package
 * is disabled. The boot reads it once its registry is complete
 * (`AppPlugin`, `kernel:bootstrapped`): the environment's state file records
 * only disables, so a reading package that boots enabled beside a disabled
 * field package (a release that added the rule, or a state file written
 * before the enable door judged this) lands here without passing any door.
 * Ordered by package, object and rule.
 */
export function readServedWithheldFieldReaders(registry: any): EnableDependentRule[] {
    if (typeof registry?.getObjectContributors !== 'function'
        || typeof registry?.getAllObjects !== 'function'
        || typeof registry?.getStorageObject !== 'function'
        || typeof registry?.isPackageDisabled !== 'function'
        || typeof registry?.getAllPackages !== 'function') return [];
    const off = (id: unknown): boolean => registry.isPackageDisabled(id);
    const packages = registry.getAllPackages() as Array<{ manifest?: { id?: unknown } }>;
    if (!packages.some((pkg) => off(pkg?.manifest?.id))) return [];
    return readWithheldFieldReaders(registry, foldByName(registry.getAllObjects()), off)
        .sort((a, b) => a.packageId.localeCompare(b.packageId)
            || a.object.localeCompare(b.object)
            || a.rule.localeCompare(b.rule));
}

/**
 * The boot's one sentence for {@link readServedWithheldFieldReaders}: what every
 * write to the named objects now answers, every rule, and the remedies.
 */
export function servedWithheldFieldReadersMessage(readers: readonly EnableDependentRule[]): string {
    const one = readers.length === 1;
    const listed = readers
        .map((d) => `${d.packageId} · ${d.object} · ${d.rule} (reads ${d.fields.join(', ')})`)
        .join('; ');
    const objects = [...new Set(readers.map((d) => d.object))].sort();
    const adders = [...new Set(readers.flatMap((d) => d.withheldBy))].sort();
    return `${one ? 'An active validation rule reads a field' : `${readers.length} active validation rules read fields`} `
        + `that a disabled package adds through objectExtensions, so every write to ${objects.join(', ')} is refused `
        + `(400 VALIDATION_FAILED) until this is resolved — ${listed}. Switch off or change ${one ? 'that rule' : 'those rules'}, `
        + `disable the package that serves ${one ? 'it' : 'them'}, or enable `
        + `${adders.length === 0 ? 'the package that adds the field' : adders.map((id) => `'${id}'`).join(', ')}.`;
}

/**
 * The sentence an enable-side dependent-rule refusal carries: `lead` (what was
 * refused), then every rule as `package · object · rule (reads FIELD, …)`, then
 * the two remedies, the second naming the disabled packages that add the fields.
 */
function enableDependentRulesMessage(lead: string, dependents: readonly EnableDependentRule[]): string {
    const one = dependents.length === 1;
    const listed = dependents
        .map((d) => `${d.packageId} · ${d.object} · ${d.rule} (reads ${d.fields.join(', ')})`)
        .join('; ');
    const adders = [...new Set(dependents.flatMap((d) => d.withheldBy))].sort();
    const enableFirst = adders.length === 0
        ? 'enable the package that adds the field first'
        : `enable ${adders.map((id) => `'${id}'`).join(', ')} first`;
    return `${lead}: ${one
        ? 'an active validation rule the enable would serve reads a field'
        : `${dependents.length} active validation rules the enable would serve read fields`} that a disabled package adds `
        + `through objectExtensions, which ${one ? 'stays' : 'stay'} withheld — ${listed}. `
        + `Switch off or change ${one ? 'that rule' : 'those rules'} first, or ${enableFirst}.`;
}

/**
 * [#14451] `POST /packages/:id/duplicate` — the SOURCE must be a BASE.
 *
 * ## The measurement
 *
 * `POST /api/v1/packages/com.example.todo/duplicate` against a RUNNING code
 * package (`examples/app-todo`, one object + four flows + views + dashboards +
 * reports) answered **HTTP 200**:
 *
 *     {"success":true,"data":{"success":false,"copiedCount":0,"failedCount":0,
 *      "targetPackageId":"com.acme.dupbase","copied":[],"failed":[]}}
 *
 * …and left a real, empty package record behind: `com.acme.dupbase` appeared in
 * `GET /packages` (scope-less, so `writable: true`), its detail door answered
 * 200, and its manifest embedded a copy of the SOURCE bundle
 * (`manifest.manifest.id === 'com.example.todo'`). Reproduced independently
 * twice, on two separate `os dev` processes.
 *
 * ## Why `copiedCount: 0` is BY CONSTRUCTION, not a copy that failed
 *
 * {@link ObjectStackProtocolImplementation.duplicatePackage} clones the rows
 * `sys_metadata` holds for the source (`{ package_id: source, state: 'active' }`).
 * A code package's metadata is CODE — it is registered from an artifact at boot
 * and has no `sys_metadata` rows at all — so the scan is not a copy that came
 * back empty, it is a copy that could never have found anything. The scan
 * cannot fail either, which is what made the old answer unfalsifiable: a
 * `copied: []` that means "this gesture does not apply here" was byte-identical
 * to one meaning "the base really is empty".
 *
 * That is the #11063 ruling, one route over and pointed at a WRITE — **"a read
 * that could not happen must not be reported as a read that found nothing."**
 *
 * ## Why the refusal, rather than teaching duplicate to clone code items
 *
 * ADR-0070 D4 is DECLARED AND NOT BUILT — the ADR's own status line says
 * "D4–D6 remaining", and D4's text names its object precisely: *"Duplicate:
 * clone a **base** into a new writable package (the Airtable 'duplicate base'
 * gesture)."* A base is a writable DB package (D-TL;DR 2). So this route is not
 * a broken implementation of D4; it is a route shipped AHEAD of it, and the
 * "duplicate base" prose around it describes an aspiration rather than a
 * contract the code is failing to meet.
 *
 * Making it clone a code package's items would extend D4 from bases to code
 * packages — a NEW decision, and one the ADR itself still lists as open
 * ("should customising a code item also fork it into a writable base?
 * *Leaning: keep overlay for surgical tweaks*"). Two built answers exist
 * instead: customizing in the package's paired `<id>.custom` (ADR-0146 D2/D3,
 * {@link customizeInPairRemedy}), and, for an editable copy of the
 * whole package, its `unmanaged` install, which the install door judges (the
 * package must permit it, and the copy cannot sit beside a managed install of
 * the same package). So the honest behaviour of an unbuilt gesture is to say
 * so and name both.
 *
 * ## Shape
 *
 * Same PREDICATE as every other writability verdict in this file
 * ({@link isWritablePackage}, ADR-0070 D2 — #8146's "one answer to 'is this
 * package writable?'"), a DIFFERENT code. `WRITABLE_PACKAGE_REQUIRED` would be
 * a lie by implicature here: nothing is being written to the source, and its
 * remedy ("use a writable package") reads as *make the source writable*, which
 * is neither possible nor the point. `DUPLICATE_SOURCE_NOT_A_BASE` names the
 * one thing the caller can act on — pick a base, customize in its pair,
 * or install it unmanaged where it permits that.
 *
 * ⛔ Deliberately NOT a check on emptiness. A WRITABLE base holding no active
 * rows still duplicates to `copiedCount: 0`, and that answer stays exactly as
 * it is: that read HAPPENED and found nothing, which is the legitimate arm of
 * the same ruling. The axis is whether the gesture applies, not whether it
 * found anything.
 *
 * Runs BEFORE the protocol call, which is what makes it observable: the shell
 * package is minted INSIDE `duplicatePackage` (its `installPackage` call
 * precedes the copy loop), so a refusal that ran afterwards would still leave
 * the empty `com.acme.dupbase` the report is about. Same "refuse before you
 * mutate" ordering as {@link requireWritablePackage}, for the same reason.
 *
 * An id that resolves to nothing is treated as writable, exactly as
 * {@link requireWritablePackage} treats it — an unknown source falls through to
 * the protocol rather than being re-labelled 422, so this gate never becomes an
 * existence oracle.
 *
 * Returns a refusal result to short-circuit on, or `null` to proceed.
 */
function requireDuplicableSource(
    deps: DomainHandlerDeps,
    engine: unknown,
    id: string,
): HttpDispatcherResult | null {
    if (isWritablePackage(engine, id)) return null;
    return {
        handled: true,
        response: deps.error(
            `[duplicate_source_not_a_base] Cannot duplicate package '${id}': it is read-only `
            + `(provided by code or an installed app), and duplicate clones a writable base's `
            + `stored metadata rows. A code package's metadata is delivered as code, so there are `
            + `no rows to clone and the copy would be empty (ADR-0070 D4 duplicates a BASE). `
            + `Duplicate a base you own, or ${customizeInPairRemedy(id, engine)} `
            + `For an editable copy of the whole package, install it unmanaged instead `
            + `(installMode 'unmanaged'), where its manifest's installModes permits that.`,
            422,
            {
                code: 'DUPLICATE_SOURCE_NOT_A_BASE',
                packageId: id,
                docs: 'docs/adr/0070-package-first-authoring.md',
            },
        ),
    };
}

/**
 * Handles Package Management requests
 *
 * REST Endpoints:
 * - GET    /packages          → list all installed packages
 * - GET    /packages/:id      → get a specific package
 * - POST   /packages          → install a new package
 * - DELETE  /packages/:id      → uninstall a package
 * - PATCH  /packages/:id/enable  → enable a package
 * - PATCH  /packages/:id/disable → disable a package
 * - POST   /packages/:id/publish → publish a package (metadata snapshot)
 * - POST   /packages/:id/revert  → revert a package to last published state
 * 
 * Uses ObjectQL SchemaRegistry directly (via the 'objectql' service).
 *
 * **Error handling.** Every `catch` here goes through `deps.errorFromThrown(e,
 * 500)` — never `deps.error(e.message, …)`. Each of these routes calls into the
 * protocol service, whose errors carry their own HTTP status as `status` (the
 * codebase convention: `OBJECT_NOT_FOUND`, `RECORD_NOT_FOUND`, `CLONE_DISABLED`,
 * …), and can be a record `ValidationError` carrying `fields[]`. Hand-rolling
 * `e.statusCode || 500` saw neither — #3867 fixed exactly that read in
 * `errorResponseBase` and #3918 taught `errorFromThrown` the validation shape,
 * but these call sites bypassed both, so a deliberate 404 still rendered as a
 * 500 and `fields[]` was still dropped. Route new handlers through the shared
 * helper rather than re-deriving the status here.
 *
 * [#21727] ONE recognised carrier answers ahead of that helper: the install
 * branch's `ProtocolIncompatibleError`, through `protocolIncompatibleAnswer`
 * (`@objectstack/metadata-core`, shared with the install-local door, #21762).
 * It still answers the status the error declares. What it adds is the
 * structured diagnostic, which the shared resolver's closed `details` list
 * drops by design.
 */
/**
 * [#14375 / ADR-0130 Consequences row 6] Decorate one registry row with the
 * server's OWN writability verdict.
 *
 * Studio's package switcher used to derive "writable" client-side from
 * `manifest.scope` alone (`scope !== 'project'`). That is not the rule this
 * server enforces: {@link isWritablePackage} (ADR-0070 D2) reads
 * `engine.manifests` FIRST — a package booted from an artifact through
 * `registerApp` is read-only whatever its scope says, and a scope-less BOOTED
 * package lands there too. ⛔ That scope-less row is NOT a module carried by a
 * multi-package artifact: `defineStack` parses every `packages[]` entry through
 * `ManifestSchema` (`spec/src/stack.zod.ts`, `ArtifactPackageEntrySchema`),
 * whose `scope` is `.default('project')`, so no package of a compiled artifact
 * is ever scope-less. A row reaches the registry scope-less only WITHOUT that
 * parse: a marketplace install / offline file import
 * (`manifestService.register(rawBody)` → `ql.registerApp` — booted, hence
 * read-only), or a Studio-created base through `POST /api/v1/packages`
 * (`body.manifest || body` → `installPackage`, which stores a key-by-key copy
 * and applies no defaults — hence writable). The client cannot see
 * `engine.manifests`, so it cannot tell those two apart; only the
 * server can, so the server says it — with the SAME predicate the authoring
 * and lifecycle gates use, which is #8146's ruling ("one answer to 'is this
 * package writable?'") applied to the read door.
 *
 * A spread COPY: the registry's own record is never mutated and the verdict is
 * never stored — it is a property of the running engine, recomputed per read.
 * The row is keyed the way the registry keys it (`manifest.id`, falling back
 * to a bare `id`), so the verdict is asked about the same package the row is.
 */
function withWritableVerdict<T extends { manifest?: { id?: unknown }; id?: unknown }>(
    engine: unknown,
    row: T,
): T & { writable: boolean } {
    const manifestId = row?.manifest?.id;
    const id = typeof manifestId === 'string' ? manifestId : (typeof row?.id === 'string' ? row.id : undefined);
    return { ...row, writable: isWritablePackage(engine, id) };
}

/**
 * [#28318] Decorate one registry row with the disable door's verdict,
 * `disableable` ({@link isDisableablePackage}). A separate key, never folded
 * into `writable`: a module of an installed app is `disableable` and not
 * `writable` — it may be switched off, never authored into — and the Console
 * offers Disable / Enable from this key alone. Same shape as
 * {@link withWritableVerdict}: a spread copy, keyed the way the registry keys
 * the row, recomputed per read and never stored.
 */
function withDisableableVerdict<T extends { manifest?: { id?: unknown }; id?: unknown }>(
    engine: unknown,
    row: T,
): T & { disableable: boolean } {
    const manifestId = row?.manifest?.id;
    const id = typeof manifestId === 'string' ? manifestId : (typeof row?.id === 'string' ? row.id : undefined);
    return { ...row, disableable: isDisableablePackage(engine, id) };
}

/**
 * [#40333] Decorate one registry row with the uninstall door's verdict,
 * `uninstallable` ({@link isUninstallablePackage}). A separate key, never
 * folded into `writable`: the organization customization package is writable
 * and not uninstallable. Same shape as {@link withWritableVerdict}.
 */
function withUninstallableVerdict<T extends { manifest?: { id?: unknown }; id?: unknown }>(
    engine: unknown,
    row: T,
): T & { uninstallable: boolean } {
    const manifestId = row?.manifest?.id;
    const id = typeof manifestId === 'string' ? manifestId : (typeof row?.id === 'string' ? row.id : undefined);
    return { ...row, uninstallable: isUninstallablePackage(engine, id) };
}

/**
 * Every verdict a read door stamps on a projected row, in one place
 * (`writable`, `disableable`, `uninstallable`), and [#40333, ADR-0146 D3 merge
 * question 18] `admittedTypes` on the organization customization package
 * alone — the types its type gate admits, absent on every other row. A
 * syncable package carries `syncedTypes` instead: the types the sync commands
 * carry (ADR-0171 D2), which no gate enforces.
 */
function withServedVerdicts<T extends { manifest?: { id?: unknown; syncable?: unknown }; id?: unknown }>(
    engine: unknown,
    row: T,
): T & { writable: boolean; disableable: boolean; uninstallable: boolean; admittedTypes?: string[]; syncedTypes?: string[] } {
    const stamped = withUninstallableVerdict(engine, withDisableableVerdict(engine, withWritableVerdict(engine, row)));
    const manifestId = row?.manifest?.id;
    const id = typeof manifestId === 'string' ? manifestId : (typeof row?.id === 'string' ? row.id : undefined);
    return isOrganizationCustomizationPackageIn(engine, id)
        ? { ...stamped, admittedTypes: [...ORGANIZATION_CUSTOMIZATION_METADATA_TYPES] }
        : row?.manifest?.syncable === true
            ? { ...stamped, syncedTypes: [...SYNCABLE_PACKAGE_METADATA_TYPES] }
            : stamped;
}

/**
 * [#46620] The `package` slot members this domain reads: the `sys_packages`
 * store (`PackageService`, `@objectstack/service-package`).
 */
interface StoredPackageReads {
    get?(id: string, version?: string): Promise<StoredPackageRow | null>;
    list?(): Promise<StoredPackageRow[]>;
}

/** One `sys_packages` row, as the store hands it out. */
interface StoredPackageRow {
    id: string;
    manifest?: unknown;
    created_at?: unknown;
    updated_at?: unknown;
    [PACKAGE_LOAD_REFUSAL]?: string;
}

/**
 * [#46620] A package that is STORED and not LOADED, in the shape of a registry
 * record. `POST /packages/publish` writes the `sys_packages` row and leaves the
 * running registry alone; the next boot loads every stored row. Until then the
 * package exists (its delete deletes it) and serves nothing, so it carries the
 * declared status that says so, `installing`, and never `installed`. A row this
 * process's boot refused to load waits for nothing: it is `error`, with the reason.
 */
function unloadedPackageRecord(row: StoredPackageRow | null | undefined): { manifest: any } & Record<string, unknown> | undefined {
    if (!row || typeof row.manifest !== 'object' || row.manifest === null) return undefined;
    const refusal = row[PACKAGE_LOAD_REFUSAL];
    const installedAt = storedStampToIso(row.created_at);
    const updatedAt = storedStampToIso(row.updated_at);
    return {
        manifest: row.manifest,
        source: 'authored',
        status: refusal === undefined ? 'installing' : 'error',
        ...(refusal === undefined ? {} : { errorMessage: refusal }),
        enabled: true,
        ...(installedAt ? { installedAt } : {}),
        ...(updatedAt ? { updatedAt } : {}),
    };
}

/** A `sys_packages` stamp (`YYYY-MM-DD HH:MM:SS[.mmm]`, UTC) as ISO 8601; `undefined` for any other form. */
function storedStampToIso(stamp: unknown): string | undefined {
    if (typeof stamp !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(stamp)) return undefined;
    const at = new Date(`${stamp.replace(' ', 'T')}Z`);
    return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/**
 * [#46620] The marks `@objectstack/service-package` leaves for this reader, by
 * the global symbol registry because neither is part of its declared surface:
 * its refusal to read through a driver that runs no SQL, and, on a row the boot
 * refused to load, the reason.
 */
const PACKAGE_SEAM_UNREADABLE = Symbol.for('objectstack.service-package.seam-unreadable');
const PACKAGE_LOAD_REFUSAL = Symbol.for('objectstack.service-package.load-refusal');

/**
 * [#46620] Read the stored packages, or `undefined` where nothing can be
 * stored: a host with no `package` service, one whose driver runs no SQL, or
 * one whose table was never created. ⛔ Every other failure propagates and is the request's answer
 * (`503`): a store that was not read is never "not found".
 */
async function readStoredPackages<T>(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    read: (store: StoredPackageReads) => Promise<T> | undefined,
): Promise<T | undefined> {
    const store: StoredPackageReads | undefined = await deps.resolveService(context, 'package');
    if (!store) return undefined;
    try {
        return await read(store);
    } catch (e) {
        if ((e as any)?.[PACKAGE_SEAM_UNREADABLE] === true || isMissingTableError(e, 'sys_packages')) return undefined;
        throw e;
    }
}

/** [#46620] The unloaded package stored under `id` ({@link unloadedPackageRecord}). Asked only for an id the registry does not hold. */
async function unloadedPackage(deps: DomainHandlerDeps, context: HttpProtocolContext, id: string, version?: string) {
    return unloadedPackageRecord(await readStoredPackages(deps, context, (store) =>
        typeof store.get === 'function' ? store.get(id, ...(version === undefined ? [] : [version])) : undefined));
}

/**
 * [#46620] The engine as the package verdicts read it, with `record` answered
 * for `id`: an unloaded package is judged by its stored manifest, as the boot
 * that loads it will be.
 */
function engineWithUnloadedPackage(engine: any, id: string, record: { manifest: any }): any {
    return {
        manifests: engine?.manifests,
        registry: { getPackage: (asked: string) => engine?.registry?.getPackage?.(asked) ?? (asked === id ? record : undefined) },
    };
}

/**
 * [#46620] The verdicts of an unloaded package. The delete door takes it, so
 * `uninstallable` is that door's own verdict. The save and disable doors do
 * not: they answer for loaded packages only, so both are `false` until then.
 */
function withUnloadedVerdicts<T extends { manifest?: { id?: unknown } }>(engine: any, id: string, record: { manifest: any }, row: T) {
    return { ...withServedVerdicts(engineWithUnloadedPackage(engine, id, record), row), writable: false, disableable: false };
}

/** The packages the list and its summary serve (#46620, #46686): the registry's, then the stored ones it has not loaded, each with its verdicts' stamp. */
async function listedPackages(deps: DomainHandlerDeps, context: HttpProtocolContext, registry: any): Promise<ListedPackageRow[]> {
    const stored = await readStoredPackages(deps, context, (store) => typeof store.list === 'function' ? store.list() : undefined);
    const unloaded = (stored ?? []).flatMap((row) => {
        const record = registry.getPackage(row.id) === undefined ? unloadedPackageRecord(row) : undefined;
        return record ? [{ record, stamp: ((engine, served) => withUnloadedVerdicts(engine, row.id, record, served)) as StampServedVerdicts }] : [];
    });
    return [...registry.getAllPackages().map((record: any) => ({ record, stamp: withServedVerdicts })), ...unloaded];
}

/**
 * What `?version=` on `GET /packages/:id` asked for (#17416).
 *
 * ## The defect this exists to close
 *
 * The route ACCEPTED `?version=` and no surface serving it ever read the
 * parameter. `ScopedEnvironmentClient.packages.get(id, version)`
 * (`packages/client/src/index.ts`) declares `version?: string` and appends it,
 * so the caller was answered `200` with the INSTALLED row and nothing in the
 * status, headers or body told it apart from a version-scoped read that
 * actually happened. The handler that honoured it — the REST registrar's twin
 * of this route — went with the duplicate response shape in #14503 / #16628,
 * and this dispatcher domain never had that read to inherit.
 *
 * Maintainer ruling on #17416: honour the parameter, or refuse it so the caller
 * knows. ⛔ Silently ignoring is not a third option. This is the honouring
 * half, and it is a request-side change only: the response shape is untouched
 * (that surface is #12034's, bound separately), so one route still answers with
 * exactly one body shape.
 *
 * ## `latest` and "absent" are the SAME request, deliberately
 *
 * The deleted handler read `requested.value || 'latest'` and its store treated
 * `latest` as `ORDER BY created_at DESC LIMIT 1` — so "no version" and
 * "`?version=latest`" named one request there. They name one request here too:
 * the registry holds exactly one row per package id and it is the installed,
 * newest one. ⛔ Not a new sentinel invented at this door — continuity with the
 * contract the deleted door published.
 *
 * ## Why a repeated parameter is NOT resolved here
 *
 * `IHttpRequest.query` is `Record<string, string | string[]>` and the array arm
 * is live on every adapter this repo ships, so `?version=a&version=b` reaches
 * this door as `['a','b']` — a well-formed request carrying two conflicting
 * intents. Picking one silently is a wrong answer delivered as a success, which
 * is the defect class #17416 is about, so it is not done.
 *
 * ## What it answers instead, and where that answer comes from (#17672)
 *
 * `400` with {@link repeatedQueryParamMessage} — the repo's ONE message for
 * this condition, imported from `packages/rest/src/query-multiplicity.ts`,
 * whose header is the authority on the rule. The status is the same one commit 293476148
 * chose for this same condition on this same route, and the code is
 * `VALIDATION_ERROR`: `deps.error(msg, 400)` derives it from
 * `standardErrorCodeForHttpStatus(400)`, the standard catalog's member for 400,
 * so nothing in `packages/spec` moves for it.
 *
 * ⚠️ #17668 shipped this refusal as a `404` carrying a SECOND sentence written
 * here, because that module was reachable from nowhere outside its package.
 * That made a request-shape error indistinguishable from the two genuine
 * not-founds this same door answers — "you asked for a version I do not have"
 * and "no such id" — which is precisely what #17672 filed. The fix was
 * reachability, not judgement: `@objectstack/rest`'s barrel now publishes the
 * message and this door calls it, so the sentence a caller is told for a
 * repeated parameter is the same one on every door that has the rule.
 *
 * ⛔ The gate beside it (`refuseRepeatedQueryParams`) is deliberately NOT
 * called: it writes the bare ADR-0112 body onto a `res`, and this surface's
 * envelope is `deps.error`'s, which adds the `success` / `httpStatus` siblings
 * (measured — the gate's body fails `BaseResponseSchema` here). ⛔ And a copy
 * of the rule in this package is never the answer: one rule, one message.
 *
 * ## Ordering — the id refusal still wins (#17416, unchanged)
 *
 * The multiplicity check stays where #17416 put the version scope: AFTER the id
 * lookup. An id this registry does not hold is still answered
 * `Package '<id>' not found`, whether or not a repeated `?version=` rode along
 * — this card moved the status of a refusal, ⛔ not the order of two refusals.
 *
 * A one-element array is one occurrence encoded differently by an adapter and
 * is unwrapped, per that same rule's stated semantics.
 */
type RequestedVersion =
    | { readonly kind: 'unscoped' }
    | { readonly kind: 'exact'; readonly value: string }
    | { readonly kind: 'repeated'; readonly count: number };

function readRequestedVersion(raw: unknown): RequestedVersion {
    if (Array.isArray(raw)) {
        if (raw.length > 1) return { kind: 'repeated', count: raw.length };
        return readRequestedVersion(raw[0]);
    }
    if (typeof raw !== 'string') return { kind: 'unscoped' };
    // `latest` is the installed row — see this type's header.
    if (raw === 'latest') return { kind: 'unscoped' };
    return { kind: 'exact', value: raw };
}

/** One zod issue, as far as {@link installBodyRefusal} reads it. */
interface InstallBodyIssue {
    readonly code: string;
    readonly path: ReadonlyArray<PropertyKey>;
    readonly message: string;
    readonly keys?: ReadonlyArray<string>;
}

/**
 * [#19328] The sentence `POST /api/v1/packages` answers when the body parses
 * through NEITHER declared form of `PackageInstallBodySchema`.
 *
 * ## Which form the caller wrote — the declaration's own discriminator
 *
 * The union's two branches are disjoint BY CONSTRUCTION, and the spec
 * docblock says why: `ManifestSchema` is a strict close with no `manifest`
 * key, and the wrapped request REQUIRES one. So "does the body carry a
 * `manifest` key" is not a heuristic this door invented — it is the fact that
 * makes the union unambiguous. A body with the key can only ever pass the
 * wrapped branch; a body without it, only the bare one.
 *
 * The verdict is the UNION's, taken by the caller before this runs. What this
 * adds is WHERE: zod reports a failed union as one `invalid_union` carrying
 * both branches' complaints, and the branch the caller did not write explains
 * nothing — a wrapped body read as a bare manifest "lacks `id`" and has an
 * "unrecognised key `manifest`". So the form the caller wrote is re-parsed
 * alone and ITS issues are the ones located. ⛔ The shared union-branch
 * ranking (`zodIssuesToFields`) is not used for this: measured, it picks the
 * bare branch for `{ manifest: null, … }` and reports both branches for a bare
 * body missing `type`, because it ranks by issue shape and cannot know that
 * one key decides the form.
 *
 * ## The one prescription it adds — install options spelled on the bare form
 *
 * `settings`, `enableOnInstall`, `overwrite` and the wrapped request's other
 * option keys are not manifest keys, and `ManifestSchema`'s strict close
 * refuses them by name. The declaration states the remedy in as many words —
 * «a caller that needs an option sends the wrapped form» — so the refusal
 * says so, naming the keys it found. The option set is read OFF the wrapped
 * declaration (`PackageInstallRequestSchema.shape`), ⛔ never listed here: a
 * key the declaration gains is prescribed for with no edit to this file.
 * `overwrite` alone also rides the query string, which a bare body may use.
 *
 * Each issue's own `message` is surfaced verbatim, as the id leg surfaces
 * `manifestIdRefusal`: the strict close's unknown-key sentence is the
 * declaration's, and rewording it here would be a second sentence for one
 * rule.
 */
function installBodyRefusal(body: unknown, unionIssues: ReadonlyArray<InstallBodyIssue>): string {
    const wrapped = body !== null && typeof body === 'object' && 'manifest' in body;
    // The bare branch is the union's own, `PackageInstallManifestSchema` — ⛔ not
    // `ManifestSchema`, which admits the platform scopes this door refuses, so a
    // re-parse through it passed and the bare-form refusal lost its sentence.
    const branch = (wrapped ? PackageInstallRequestSchema : PackageInstallManifestSchema).safeParse(body);
    // By the disjointness above the branch cannot pass where the union failed;
    // if a future union ever made it, the union's own issues still say what
    // was refused rather than an empty sentence.
    const issues: ReadonlyArray<InstallBodyIssue> = branch.success ? unionIssues : branch.error.issues;
    const located = issues
        .map((issue) => `${issue.path.map(String).join('.') || '(body)'}: ${issue.message}`)
        .join('; ');
    const form = wrapped
        ? 'the WRAPPED form, { manifest, …install options }'
        : 'the BARE form, a manifest as the whole body';
    let text = `Invalid package install body (read as ${form}) — ${located}`;
    if (!wrapped) {
        const optionKeys = new Set(
            Object.keys(PackageInstallRequestSchema.shape).filter((key) => key !== 'manifest'),
        );
        const misplaced = issues
            .filter((issue) => issue.code === 'unrecognized_keys' && issue.path.length === 0)
            .flatMap((issue) => issue.keys ?? [])
            .filter((key) => optionKeys.has(key));
        if (misplaced.length > 0) {
            const named = misplaced.map((key) => `\`${key}\``).join(', ');
            const fields = misplaced.map((key) => `"${key}": …`).join(', ');
            text += ` — ${named} ${misplaced.length === 1 ? 'is an install option' : 'are install options'}, `
                + `never a manifest key: send the wrapped form { "manifest": { … }, ${fields} }`
                + (misplaced.includes('overwrite') ? ', or `?overwrite=true` on the query string' : '');
        }
    }
    return text;
}

/**
 * The version the registry's row for a package IS (#17416).
 *
 * `manifest.version` is read FIRST because it is the field the producer
 * actually writes: `SchemaRegistry.installPackage` stores a projection of the
 * manifest, and nothing in the registry populates `installedVersion` — which
 * `packages/spec/src/kernel/package-registry.zod.ts` declares `.optional()` and
 * documents as a mirror («Mirrors manifest.version for quick access»). So the
 * mirror is a fallback for a row some other producer filled in, ⛔ never a
 * tolerated alias for an off-spec spelling: both keys are declared, and a row
 * where they disagree is a producer defect this door cannot repair.
 *
 * Comparison is exact string equality — the same predicate the durable store
 * uses (`AND version = ?` in `@objectstack/service-package`), so the two
 * answers about "is this package at version v" cannot drift into semver range
 * semantics at one of them.
 */
function installedVersionOf(pkg: unknown): string | undefined {
    const src = pkg as { manifest?: { version?: unknown }; installedVersion?: unknown } | null;
    const fromManifest = src?.manifest?.version;
    if (typeof fromManifest === 'string' && fromManifest !== '') return fromManifest;
    const mirror = src?.installedVersion;
    return typeof mirror === 'string' && mirror !== '' ? mirror : undefined;
}

/**
 * The `?enabled=` filter of `GET /api/v1/packages`, read the way the schema
 * that publishes it declares it (commit 0862063ba — ruling item 2 of #17667).
 *
 * ⭐ THE DECLARATION IS THE AUTHORITY, and it is quoted here so the next reader
 * does not have to reconstruct it from this function's behaviour.
 * `ListInstalledPackagesRequestSchema` (`packages/spec/src/api/package-api.zod.ts`)
 * declares — a key commit ada701220 kept rather than retired:
 *
 * ```ts
 *   enabled: z.boolean().optional()
 *     .describe('Filter by enabled state'),
 * ```
 *
 * Four properties are read off that one line, and every one of them is a
 * decision this door would otherwise have had to invent:
 *
 * - **the name** — `enabled`, not `disabled` and not `status`;
 * - **the type** — `z.boolean()`: TWO spellings on the wire and no third. That
 *   is why the coercion is {@link parseBooleanParam} rather than a local
 *   `=== 'true'`: the same declared type on `ListNotificationsRequestSchema.read`
 *   is read by that parser one domain over;
 * - **the default when absent** — there is NONE. `.optional()` with no
 *   `.default()` means an absent key is an absent key, so it has to stay
 *   reachable as `undefined` and must never collapse into `false`;
 * - **absent ≠ an explicit value** — and the difference is load-bearing in the
 *   direction that is easy to get backwards. Absent means NO FILTER (every
 *   row, enabled and disabled alike, which is what this door served before
 *   this card). `enabled=false` is a FILTER and selects the disabled rows
 *   only. The first-party SDK already spells exactly that distinction —
 *   `if (filters?.enabled !== undefined) params.set('enabled', String(filters.enabled))`
 *   in `packages/client/src/index.ts` — so `?enabled=false` is a request this
 *   door receives from a shipped producer, ⛔ not a hypothetical.
 *
 * ⛔ The ruling's own words for this item are 「one filter line, same shape as
 * `status`」. The shape is NOT transferable and this is the one place to say
 * so: `status` is declared `z.enum([…])` and read as `if (query?.status)` plus
 * a string comparison. Applied to a declared BOOLEAN, that truthiness guard
 * and that comparison are wrong twice — the string `'false'` is truthy so the
 * guard admits it, and `p.enabled === 'false'` matches no row at all, so the
 * caller who asked for the disabled half would be handed an empty list with a
 * `200`. The filter is one line; its READ cannot be a copy of `status`'s.
 *
 * ## Multiplicity is answered before the type, by this door's own rule
 *
 * `?enabled=true&enabled=false` is a well-formed request carrying two
 * conflicting intents, and `IHttpRequest.query` declares that array arm. This
 * door already answers that condition for `?version=` with
 * {@link repeatedQueryParamMessage} (#17672), so `enabled` answers it with the
 * same sentence rather than a second one. A ONE-element array is one
 * occurrence encoded differently by an adapter and is unwrapped, and an empty
 * array is no occurrence — both per that rule's own header, which is why this
 * cannot simply hand the raw value to {@link parseBooleanParam} (it refuses
 * every array, `['true']` included).
 *
 * @returns `repeated` for the refusal the caller renders, or `value` carrying
 *          the tri-state filter: `undefined` (no filter), `true`, `false`.
 *          Throws {@link parseBooleanParam}'s declared validation failure —
 *          `400` / `VALIDATION_FAILED` with a `details.fields[]` entry naming
 *          `enabled` — for a spelling the declared type does not admit.
 */
function readEnabledFilter(raw: unknown): { kind: 'repeated'; count: number } | { kind: 'value'; value: boolean | undefined } {
    if (Array.isArray(raw) && raw.length > 1) return { kind: 'repeated', count: raw.length };
    return { kind: 'value', value: parseBooleanParam('enabled', Array.isArray(raw) ? raw[0] : raw) };
}

/**
 * [#23214] The package WRITE doors' single-valued query flags — `?keepData=`
 * on `DELETE /packages/:id`, `?overwrite=` on `POST /packages` — answered the
 * way `enabled` and `version` already are: a name supplied more than once is
 * refused `400` with {@link repeatedQueryParamMessage}, the one sentence this
 * door uses for the condition.
 *
 * Both were read as `query?.<name> === 'true'`, so a repeat — an array, on
 * every adapter that keeps repeats (`plugin-hono-server`'s `readQuery`, and
 * `@objectstack/hono`'s catch-all since this card) — compared unequal and was
 * read as ABSENT. For `keepData` that is the destructive default: the protocol
 * drops object storage unless `keepData === true`, so a caller who asked twice
 * to keep the tables had them dropped, answered `200`. For `overwrite` it
 * turned an overwrite into a `409` whose sentence misnames the cause.
 *
 * A ONE-element array is one occurrence and is unwrapped in place, and an
 * empty one is none (the `status`/`type` rule above). Asked before the
 * registry or the protocol is touched.
 *
 * @returns the refusal to answer, or `null` with `query[name]` left as one value.
 */
function refuseRepeatedWriteFlag(
    deps: DomainHandlerDeps,
    query: any,
    name: 'keepData' | 'overwrite',
): HttpDispatcherResult | null {
    const raw = query?.[name];
    if (!Array.isArray(raw)) return null;
    if (raw.length > 1) {
        return {
            handled: true,
            response: deps.error(repeatedQueryParamMessage(name, raw.length), 400),
        };
    }
    query[name] = raw[0];
    return null;
}

/**
 * [#26857] The closed query set of `POST /packages` (install). **Measured**:
 * `overwrite` alone, the query spelling of the wrapped body's own option;
 * every other install option rides the body (`PackageInstallBodySchema`).
 */
const PACKAGE_INSTALL_QUERY_PARAMS: readonly string[] = Object.freeze(['overwrite']);

/**
 * [#26857] The closed query set of `DELETE /packages/:id` (uninstall).
 * **Measured**: `keepData` alone, the flag that keeps the object tables.
 */
const PACKAGE_DELETE_QUERY_PARAMS: readonly string[] = Object.freeze(['keepData']);

/**
 * [#26713 · #26857] The closed query set of every other package write door —
 * `PATCH /packages/:id`, `…/enable`, `…/disable`, `POST …/publish`,
 * `…/publish-drafts`, `…/discard-drafts`, `…/revert`, `…/rollback`,
 * `…/commits/:commitId/revert`, `…/move-in` and `…/duplicate`.
 * **Measured**: EMPTY. Each reads the path, the session and the body (an
 * `actor`, a `commitId`, a target id, a manifest patch); none reads a query
 * parameter, and neither does any helper they call.
 */
const PACKAGE_WRITE_NO_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/**
 * [#26713 · #26857] AGENTS.md route rule 5 at the package write doors: a query
 * parameter outside the door's `declared` set is refused `400
 * VALIDATION_ERROR` with the recognition sentence every closed-query door
 * answers ({@link unknownQueryParamRefusalMessage}), in this domain's
 * envelope, as the `/meta` doors write it (#23072). Each door asks it after
 * the capability and wall gates and before the registry or the protocol is
 * read or called, so a refused call deletes, installs or changes nothing.
 * Recognition runs before the arity rule ({@link refuseRepeatedWriteFlag}),
 * which keeps its place on the two doors that declare a flag.
 *
 * Every door ignored the names it does not read. On the draft doors,
 * `publish-drafts?dryRun=true` published the drafts for real (#26713). On
 * uninstall, `?keepdata=true` or `?keep_data=true` was not `keepData`, so
 * the protocol dropped the object tables the caller asked to keep and the
 * door answered `200` (#26857).
 *
 * @returns the refusal to answer, or `null` when the query names nothing outside `declared`.
 */
function refusePackageWriteDoorQuery(
    deps: DomainHandlerDeps,
    query: unknown,
    declared: readonly string[],
): HttpDispatcherResult | null {
    const message = unknownQueryParamRefusalMessage(query, declared);
    if (message === undefined) return null;
    return { handled: true, response: deps.error(message, 400, { code: 'VALIDATION_ERROR' }) };
}

/**
 * Whether a registry row counts as enabled, for {@link readEnabledFilter}'s
 * comparison (commit 0862063ba).
 *
 * `InstalledPackageSchema` (`packages/spec/src/kernel/package-registry.zod.ts`)
 * declares the record's own key `enabled: z.boolean().default(true)`, so a row
 * that carries no `enabled` at all IS enabled by declaration — which is the
 * same read this file already makes at the install door's post-enable
 * reconciliation (`pkg?.enabled === false`). Spelled as that one-sided
 * comparison rather than `p.enabled === want` so the two halves PARTITION the
 * registry: every row answers exactly one of `?enabled=true` / `?enabled=false`
 * and the two results sum to the unfiltered list. `=== want` would drop a row
 * whose `enabled` is absent out of BOTH halves — silently, on a 200.
 */
function packageCountsAsEnabled(pkg: unknown): boolean {
    return (pkg as { enabled?: unknown } | null)?.enabled !== false;
}

export async function handlePackagesRequest(deps: DomainHandlerDeps, path: string, method: string, body: any, query: any, _context: HttpProtocolContext): Promise<HttpDispatcherResult> {
    const m = method.toUpperCase();

    // [#7033 / #7023] Anonymous-deny floor for the WHOLE /packages domain.
    // The same ADR-0056 D2 baseline (#3963) its five sibling dispatcher domains
    // — /meta, /actions, /automation, /ai, /security — already carry and this
    // one lacked: a survey drove a credential-less caller (identity resolved to
    // `principalKind: 'guest'`) straight to a 200 on the destructive
    // discard-drafts and the whole-package export. FIRST statement, ahead of
    // the ObjectQL registry probe below, so an anonymous caller is answered 401
    // before the 503 "Package service not available" and cannot use the
    // 401-vs-503 difference to fingerprint whether the package service is
    // mounted (the same ordering rationale the /automation gate records).
    // `isSystem` (never settable from the wire) and CORS `OPTIONS` preflights
    // pass. Gating the DOMAIN rather than each route is what keeps a newly added
    // package route from arriving ungated.
    {
        const ec: any = _context?.executionContext;
        if (shouldDenyAnonymous({ userId: ec?.userId, isSystem: ec?.isSystem, method: m })) {
            return {
                handled: true,
                response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }),
            };
        }
    }
    // [#24151] The body is read once the floor above has admitted the caller,
    // never ahead of it (`../deferred-request-body.ts`).
    body = readDispatchedBody(body);

    const parts = path.replace(/^\/+/, '').split('/').filter(Boolean);

    // Try to get SchemaRegistry from the ObjectQL service
    const qlService = await deps.getObjectQL(_context);
    const registry = qlService?.registry;

    // If no registry available, return 503
    if (!registry) {
        return { handled: true, response: deps.error('Package service not available', 503) };
    }

    try {
        // GET /packages → list packages
        if (parts.length === 0 && m === 'GET') {
            const denied = requireReadCapability(deps, _context); if (denied) return denied;
            // [commit 0862063ba] ⭐ THE DOOR READS `enabled` — ruling item 2 of #17667.
            //
            // Read BEFORE the registry, deliberately: a request-shape refusal
            // must not depend on server state (the same ordering argument the
            // `version` gate at the install door records). Placed after the
            // capability gate so an unauthorized caller still cannot use a
            // 400-vs-403 difference to learn anything.
            //
            // `ListInstalledPackagesRequestSchema` has declared this key all
            // along and this door never read it, so a caller filtering an
            // installed-package list by `enabled` was handed the UNFILTERED
            // list with no refusal and no warning — «declared ≠ enforced» in
            // the silent direction (Prime Directive #10), which is the one
            // shape no status, header or field on the answer distinguishes
            // from a request served as asked. {@link readEnabledFilter} is
            // where the declaration is quoted and every semantic read off it
            // is argued; ⛔ do not re-derive them here.
            const enabled = readEnabledFilter(query?.enabled);
            if (enabled.kind === 'repeated') {
                return {
                    handled: true,
                    response: deps.error(repeatedQueryParamMessage('enabled', enabled.count), 400),
                };
            }
            // [#23214] `status` and `type` are each compared with `===` against
            // ONE value below, so a repeat matched no package and the door
            // answered an empty 200, the plausible-looking wrong answer
            // `enabled` above is refused to prevent. Refused the same way, with
            // the same sentence; a one-element array is one occurrence.
            for (const name of ['status', 'type'] as const) {
                const raw = query?.[name];
                if (!Array.isArray(raw)) continue;
                if (raw.length > 1) {
                    return {
                        handled: true,
                        response: deps.error(repeatedQueryParamMessage(name, raw.length), 400),
                    };
                }
                query[name] = raw[0];
            }
            // [#46620] The packages that are stored and not loaded yet included, so
            // this door, the detail door and the delete door agree on what is here.
            let packages = await listedPackages(deps, _context, registry);
            // Apply optional filters
            if (query?.status) {
                packages = packages.filter((p) => p.record.status === query.status);
            }
            if (query?.type) {
                packages = packages.filter((p) => p.record.manifest?.type === query.type);
            }
            // Absent is absent: `undefined` means NO filter and every row
            // stays, which is what this door served before this card and what
            // `.optional()` with no `.default()` declares.
            if (enabled.value !== undefined) {
                packages = packages.filter((p) => packageCountsAsEnabled(p.record) === enabled.value);
            }
            // [#14375] Every row carries the server's own writability verdict
            // (see `withWritableVerdict`) — copies, so the registry records the
            // filters above selected stay untouched.
            //
            // [#14309] ORDER IS LOAD-BEARING: project FIRST, stamp the verdict
            // onto the projection SECOND. `toPackageResponse` is an allowlist of
            // the DECLARED record fields, and `writable` is not one of them — it
            // is this door's own computed answer. Stamped first, the projection
            // would delete it, and the deletion would be silent: a 200 with the
            // field simply absent. `withWritableVerdict` reads only
            // `manifest.id`, which the projection keeps, so it is indifferent to
            // running second. Pinned in `packages-serializable-response.test.ts`
            // so a future reorder is a red test rather than a missing field.
            // [#28318] `disableable` (see `withDisableableVerdict`) is stamped
            // the same way, after the projection, for the same reason, and
            // [#40333] `uninstallable` likewise (`withServedVerdicts`).
            const answer = await packageAnswerFor(deps, _context);
            const rows: any[] = [];
            for (const p of packages) rows.push(p.stamp(qlService, withPlacementAnswer(qlService, _context, await answer(toPackageResponse(p.record) as any))));
            // [#16781] `hasMore` is REQUIRED by
            // `ListInstalledPackagesResponseSchema` and this door did not send
            // it, so the payload it served could not parse through its own
            // declared contract. Reconciled toward the SPEC (protocol is the
            // baseline), additively — nothing that was on this wire left it.
            //
            // The value is a constant `false` because it is TRUE, not because
            // it is convenient: this door applies the `status` / `type` /
            // `enabled` filters and then returns every remaining row. It reads no
            // `limit` and no `cursor`, so there is never a next page to
            // announce and `nextCursor` (optional) stays absent. If this route
            // ever starts paginating, `hasMore` is the key that has to start
            // telling the truth — which is exactly why it is declared.
            return { handled: true, response: deps.success({ packages: rows, total: rows.length, hasMore: false }) };
        }

        // POST /packages → install package.
        // Route through the canonical `protocol.installPackage` primitive so
        // the install lands in BOTH the in-memory registry (what this list/detail
        // reads) AND the durable `sys_packages` table. Fall back to the bare
        // registry write only when the protocol service/method is unavailable.
        if (parts.length === 0 && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, 'Installing a package');
            if (walled) return walled;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, 'Installing a package');
            if (oneReplica) return oneReplica;
            // [#26857] Recognition first, over the measured closed set, ahead of
            // the body parse and the registry read.
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_INSTALL_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#19328] ⭐ THE DOOR PARSES THE WHOLE BODY — once, here, through
            // the union `@objectstack/spec` declares for it
            // (`PackageInstallBodySchema`: the wrapped request, or a bare
            // manifest as the whole body).
            //
            // Until this line the door parsed two legs of the manifest (`id`,
            // `version`) and read everything else positionally off the raw
            // body, so four classes the declaration refuses still answered
            // `201`: a manifest with no `type`; an unknown key inside the
            // manifest or on a bare body (stored with the package); a
            // string-typed `enableOnInstall` / `overwrite` (`'false'` matched
            // neither `=== true` nor `=== false` and installed a fresh id
            // ENABLED — the caller's intent inverted, not merely dropped); and
            // install options spelled on the bare form, which the handler
            // honoured or ignored key by key (`overwrite` and `settings`
            // honoured, `enableOnInstall` ignored, all three stored as
            // manifest keys). The two legs' own comments named the one call
            // that closes all four; this is it.
            //
            // The ruling is 基本裁决原则 —「声明而未兑现是实现缺口,补实现或退役,
            // ⛔ 不在消费端收窄」— and making a door parse what its schema
            // ALREADY declares is 拉回已声明契约, ⛔ not 扩大接受集. ⛔ Nothing in
            // `packages/spec` moves, and neither branch is relaxed: the
            // declaration's own docblock forbids it («a caller that needs an
            // option sends the wrapped form»).
            //
            // ⭐ The TOP LEVEL of the wrapped form is closed too — by the
            // declaration, not by this door. `PackageInstallRequestSchema` is a
            // `strictObject` (ruling record `5856869656`, decision batch #227
            // item 3, letter A), so an unknown top-level key such as
            // `{ manifest, enabledOnInstall: false }` fails the union by name,
            // and this door answers `400` / `VALIDATION_ERROR` and installs
            // nothing — with no line of its own for it: reading only parsed
            // keys, it does exactly what the declaration says. ⛔ Never refuse or
            // admit a key here that the declaration decides the other way: the
            // published contract and this door would then answer differently,
            // and which keys the body may carry is the declaration's decision.
            //
            // The verdict is answered after the `id` and `version` legs below,
            // which keep their own published sentences; every later read (the
            // form, `overwrite`, `settings`, `enableOnInstall`) goes through
            // the parsed value, never the raw body.
            const declaredBody = PackageInstallBodySchema.safeParse(body);
            const manifest = body.manifest || body;
            const pkgId = typeof manifest?.id === 'string' ? manifest.id.trim() : '';
            // A package id is mandatory — without one the install cannot be keyed.
            if (!pkgId) {
                return { handled: true, response: deps.error('Package id is required', 400) };
            }
            // [#19417] ⭐ THE DOOR PARSES THE `id` LEG — the declaration, by
            // reference, exactly as the `version` leg below is parsed.
            //
            // `MANIFEST_ID_PATTERN` (`packages/spec/src/kernel/manifest.zod.ts`)
            // is the reverse-domain rule declared ONCE and referenced by BOTH
            // faces of this identity — `ManifestSchema.id`, what an author
            // writes, and `PackageSchema.manifestId`, what the registry stores
            // and publishes by. This door read `manifest.id` POSITIONALLY and
            // parsed nothing, so `id: 'pkg-a'` installed and answered `201`
            // while `defineStack()`, `os build`, `os validate` and the publish
            // face all refused the same id. The author got a package that could
            // never be rebuilt or published — «declared ≠ enforced» on a
            // PUBLISHED API contract, the shape Prime Directive #10 refuses
            // outright, and the failure 北极星 clause 4 names in as many words:
            // "what is wrong must be loudly refused with a prescription, never
            // silently stored".
            //
            // The authorising ruling is 基本裁决原则 —「声明而未兑现是实现缺口,
            // 补实现或退役,⛔ 不在消费端收窄」— and by the mechanical boundary
            // test, making a door parse what its schema ALREADY declares is
            // 拉回已声明契约, ⛔ not 扩大接受集. Nothing in `packages/spec` moves
            // for this; the declaration was already right.
            //
            // ⭐ THE SENTENCE IS THE DECLARATION'S, NOT THIS FILE'S. The issue
            // message is SURFACED rather than reworded: `manifestIdRefusal`
            // names the key, echoes the value the author wrote, lists the
            // examples, and carries a suggestion arm that VERIFIES its candidate
            // against the pattern before offering it. Rewording it here would
            // have produced a fourth sentence for one rule and dropped the
            // repair.
            //
            // SCOPE — THE `id` LEG, with its own sentence. The rest of the body
            // (a missing `type`, unknown keys, a string-typed
            // `enableOnInstall`/`overwrite`, install options spelled on the
            // bare form) is judged by the whole-body parse below, which runs
            // after this leg and the `version` one so that neither published
            // sentence is displaced by a less specific one (#19328).
            //
            // ⭐ ORDERED AFTER THE `!pkgId` GATE, DELIBERATELY — and that is a
            // decision, because `''` fails the pattern too. Left of this gate,
            // an absent id would stop printing `Package id is required` and
            // start printing `Invalid package id ''`, which is the ONE input
            // where the refusal's suggestion arm has nothing to offer: a
            // PUBLISHED message replaced by a weaker one, for a body this door
            // already refused. The gate below therefore narrows the ACCEPT SET
            // only. `packages-install-manifest-version.test.ts` pins the same
            // precedence for the version leg («no id means no sentence this gate
            // could print»), and the artifact path's DOOR-1 precedent is not
            // this door: there the schema parse is the FIRST door, with no
            // published `required` sentence ahead of it to displace.
            //
            // ⭐ ORDERED BEFORE THE `version` GATE, for that same reason read
            // one key over: the version refusal's sentence NAMES the id
            // («add it to the manifest for '<id>'»). Prescribing a repair for a
            // package id that can never be legal sends the author round twice.
            //
            // ⛔ THE RAW VALUE IS PARSED, not `pkgId`. The trim above keys the
            // package; it must not also launder the id past its own rule, or
            // `'  com.acme.crm  '` would keep installing a manifest whose stored
            // `id` the declaration refuses. Downstream this makes the trim a
            // no-op by construction — the pattern admits no whitespace — so
            // every accepted path now has `pkgId === manifest.id`.
            //
            // ⛔ HTTP-DOOR-ONLY BY CONSTRUCTION, as the version leg is:
            // boot-time and in-process installs reach
            // `SchemaRegistry.installPackage` / `registerApp` directly and never
            // pass through this branch.
            const rawId = (manifest as any)?.id;
            const declaredId = ManifestSchema.shape.id.safeParse(rawId);
            if (!declaredId.success) {
                const [issue] = declaredId.error.issues;
                return {
                    handled: true,
                    response: deps.error(
                        issue?.message || manifestIdRefusal('manifest.id', rawId),
                        400,
                    ),
                };
            }
            // [#19120] ⭐ THE DOOR PARSES THE `version` LEG — the declaration,
            // by reference.
            //
            // `PackageInstallRequestSchema` binds `manifest: ManifestSchema`,
            // and `ManifestSchema` declares `version` REQUIRED with a semantic
            // grammar. This door parsed nothing at all: a manifest with no
            // `version` installed and answered `201`. That is «declared ≠
            // enforced» on a PUBLISHED API contract — the shape Prime Directive
            // #10 refuses outright — and it is the failure 北极星 clause 4 names
            // in as many words: "what is wrong must be loudly refused with a
            // prescription, never silently stored".
            // So the refusal is loud and carries the prescription.
            //
            // The ruling that authorises it is 基本裁决原则 —
            // 「声明而未兑现是实现缺口,补实现或退役,⛔ 不在消费端收窄」 — and by
            // the mechanical boundary test, making a door parse what its schema
            // ALREADY declares is 拉回已声明契约, ⛔ not 扩大接受集. Nothing in
            // `packages/spec` moves for this; the declaration was already right.
            //
            // SCOPE — THE `version` LEG, with its own sentence. It keeps its
            // prescription («add it to the manifest for '<id>'») ahead of the
            // whole-body parse below, which judges everything else (#19328).
            //
            // ⛔ HTTP-DOOR-ONLY BY CONSTRUCTION. Boot-time and in-process
            // installs reach `SchemaRegistry.installPackage` / `registerApp`
            // directly and never pass through this branch, so what tightens is
            // the published wire contract and nothing else.
            //
            // ⭐ ORDERED BEFORE THE 409, DELIBERATELY. A request-shape refusal
            // must not depend on server state: placed after the duplicate check,
            // one and the same under-specified body would answer `400` or `409`
            // according to whether that id happened to be installed already —
            // two different answers to one authoring mistake. The id gate above
            // still wins, because without an id there is nothing to name in the
            // sentence this gate prints.
            const declaredVersion = ManifestSchema.shape.version.safeParse((manifest as any)?.version);
            if (!declaredVersion.success) {
                return {
                    handled: true,
                    response: deps.error(
                        `manifest.version is required and must be semantic (major.minor.patch, e.g. "1.0.0") — `
                        + `add it to the manifest for '${pkgId}' and retry`,
                        400,
                    ),
                };
            }
            // [#19328] The whole-body verdict, parsed at the top of this branch,
            // answered here: after the two legs whose sentences it must not
            // displace, and — like them — ahead of the 409, so a request-shape
            // refusal never depends on whether the id happens to be installed.
            // Same envelope as those two legs: `400`, whose standard member is
            // `VALIDATION_ERROR`; ⛔ no code is minted for it.
            if (!declaredBody.success) {
                return {
                    handled: true,
                    response: deps.error(installBodyRefusal(body, declaredBody.error.issues), 400),
                };
            }
            // [#30072] ADR-0029 D7 — a package created here cannot contribute
            // navigation: neither limb below registers a contribution (only a
            // code package's `registerApp` does), so the key would be stored,
            // answered `201` and never shown. The primitive's own predicate,
            // asked here so the no-protocol fallback is judged too; ⛔ never a
            // second copy of the rule. After the whole-body verdict, ahead of
            // the 409: a request-shape refusal never depends on server state.
            const navRefusal = runtimeNavigationContributionsRefusal(manifest);
            if (navRefusal !== undefined) {
                return { handled: true, response: deps.error(navRefusal, 400) };
            }
            // Every option below is read off the PARSED request, and only when
            // the body arrived in the wrapped form — the one form that declares
            // options. The bare branch has none to read: it refused them above.
            const request = 'manifest' in declaredBody.data ? declaredBody.data : undefined;
            // Duplicate-detection: POST /packages CREATES a package. If one with
            // this id already exists, silently overwriting it destroys the existing
            // manifest (name/version/…) with no warning — a data-loss footgun
            // surfaced in Studio package-create dogfooding. Reject with 409 Conflict
            // instead. Intentional upgrade / re-install flows opt back in with
            // `overwrite: true` (wrapped body) or `?overwrite=true` (either form).
            // [#23214] A repeated `?overwrite=` is refused here, ahead of the
            // 409 and the registry read (`refuseRepeatedWriteFlag`).
            const repeatedOverwrite = refuseRepeatedWriteFlag(deps, query, 'overwrite');
            if (repeatedOverwrite) return repeatedOverwrite;
            const overwrite =
                request?.overwrite === true || query?.overwrite === 'true' || query?.overwrite === true;
            if (!overwrite && registry.getPackage(pkgId)) {
                return {
                    handled: true,
                    response: deps.error(`Package '${pkgId}' already exists`, 409),
                };
            }
            // [#24030] ADR-0070 D2 — the READ-ONLY gate, asked for the manifest's
            // id before either install limb below writes. `overwrite` only ever
            // bypassed the 409 above; nothing asked whether the id is a package
            // the deployment ships, so an overwrite over a code-booted or
            // marketplace-installed id answered 201, replaced its registry row
            // with an authored one (and, on the protocol limb, wrote its
            // `sys_packages` row) while `engine.manifests` kept judging it
            // read-only. Disable, publish, revert and delete refuse that id with
            // this same answer; ⛔ the rule is not re-derived here — it is
            // {@link requireWritablePackage}, i.e. {@link isWritablePackage}.
            //
            // Placed AFTER the 409, so an install that does not ask to overwrite
            // keeps its 409 answer for any existing id. An id nothing installed
            // is writable by the predicate's own rule, so a fresh install —
            // `overwrite` set or not — answers as before.
            const readOnly = requireWritablePackage(deps, qlService, pkgId, overwrite ? 'overwrite' : 'install');
            if (readOnly) return readOnly;
            // [ADR-0146 D3] A paired customization package id (`<base>.custom`)
            // installs only with what its ensure door writes — the base's pair
            // namespace, explicit, and the dependency on the base — or it is
            // refused `400` naming that door. Asked here, ahead of BOTH limbs,
            // because the no-protocol fallback never reaches the primitive,
            // which asks the same predicate; ⛔ never a second copy of the rule.
            // An exported pair declaring both installs, and ADR-0141 D2 judges
            // its range below.
            const pairRefusal = customizationPairManifestRefusal(manifest, (id) => registry.getPackage(id));
            if (pairRefusal !== undefined) {
                return { handled: true, response: deps.error(pairRefusal, 400) };
            }
            // [#40601] ⭐ THE PLATFORM'S MARKERS ARE NOT AN AUTHOR'S. A platform
            // package loads in-process and never reaches this door, so a body
            // declaring a platform-reserved namespace (`ManifestSchema.namespace`:
            // "base", "system", "sys") or an id under `com.objectstack.` is an
            // author's package readers would take for the platform's: refused
            // `400` / `INVALID_REQUEST` with the markers named, before anything
            // is written. (`scope: 'system'` never gets here: the install
            // manifest's own declaration narrows `scope` to `project`, §9 of
            // the body contract.) Asked after the read-only gate, so an
            // overwrite of an installed platform package keeps its `422` and
            // the pair-route remedy.
            // [#40333] This door admits the organization customization
            // package (ADR-0146 D3): its id under the prefix passes when the
            // manifest declares the package's namespace, so an export of it
            // installs here as the writable, authored package it was.
            const reservedRefusal = platformReservedMarkerRefusal(manifest, {
                packageId: pkgId,
                installed: (id) => registry.getPackage(id),
                admitOrganizationCustomization: true,
            });
            if (reservedRefusal !== undefined) {
                return {
                    handled: true,
                    response: deps.error(reservedRefusal.message, 400, { code: 'INVALID_REQUEST', ...reservedRefusal.details }),
                };
            }
            // [#40333, ADR-0146 D3 merge question 21] …only as its ensure door
            // writes it: the manifest is the platform's, so an install over an
            // installed package under the id (`overwrite: true`) would be the
            // edit `PATCH /:id` refuses, or would adopt a package the ensure
            // door refuses to adopt — refused `409` as a manifest edit; and a
            // fresh install carrying any other name, version, type,
            // dependency or key is refused `400`. Never installed disabled
            // either. All before either limb writes.
            if (isOrganizationCustomizationManifest(manifest)) {
                if (registry.getPackage(pkgId)) return organizationCustomizationActRefusal(deps, 'edit-manifest');
                const manifestRefused = organizationCustomizationManifestRefusal(manifest);
                if (manifestRefused !== undefined) {
                    return { handled: true, response: deps.error(manifestRefused, 400, { code: 'INVALID_REQUEST' }) };
                }
                if (request?.enableOnInstall === false) return organizationCustomizationActRefusal(deps, 'install-disabled');
            }
            // ⚠️ The MANIFEST handed on is the one the caller sent, ⛔ not the
            // parsed copy. `ManifestSchema` applies defaults at parse time
            // (`scope`, `defaultDatasource`), and this door has always stored
            // what it was sent — a key-by-key copy, no defaults, which is what
            // `withWritableVerdict`'s header records about a Studio-created
            // base. The parse is a GATE here, not a normaliser: once it passed,
            // the sent manifest carries no top-level key the manifest's strict
            // close refuses. (A nested shape the declaration leaves in strip
            // mode is stored as sent — unchanged by this gate, and not a class
            // this door answers for.)
            //
            // What a package answer withheld is kept when the answer comes
            // back over the SAME version: the stored value stands wherever the
            // caller sent the place as it was served to them.
            const replaced = registry.getPackage(pkgId) as { manifest?: any; settings?: any } | undefined;
            const manifestToStore = replaced?.manifest
                ? await manifestKeepingWithheld(manifest, replaced.manifest, await packageAnswerFor(deps, _context))
                : manifest;
            const settings = request?.settings
                ?? (replaced?.manifest?.version === manifest.version ? replaced?.settings : undefined);
            // [#30379 delta review, must-fix 3] Whether this install OVERWRITES a
            // row that is enabled right now, read before either limb writes. Only
            // then can `enableOnInstall: false` withhold a field a rule is served
            // against; a fresh install (or a reinstall after a delete) and an
            // overwrite of a disabled row withhold nothing served, so they honour
            // `false` exactly as #18877 rules.
            const overwritesEnabledRow = (registry.getPackage(pkgId) as { enabled?: unknown } | undefined)?.enabled === true;
            let pkg: any;
            const protocolSvc = await resolveProtocol(deps, _context).catch(() => null);
            try {
                if (protocolSvc && typeof protocolSvc.installPackage === 'function') {
                    // [#40333] This door admits the organization customization
                    // package (the gate above), and says so to the primitive —
                    // only for that manifest, so every other install's call is
                    // what it always was.
                    const out = await protocolSvc.installPackage({
                        manifest: manifestToStore,
                        settings,
                        ...(isOrganizationCustomizationManifest(manifest) ? { admitOrganizationCustomization: true } : {}),
                    });
                    pkg = out?.package ?? out;
                } else {
                    // [#21727] The no-protocol fallback runs the SAME ADR-0087
                    // D1 handshake the protocol primitive runs before its
                    // registry write (`installPackage` in
                    // `@objectstack/metadata-protocol`). Without it, a
                    // composition with no `protocol` service installed a
                    // package whose declared range excludes this runtime, which
                    // the composed door refuses. The default warn hook matches
                    // the primitive's, so no-range and unparsed ranges warn the
                    // same way on both arms.
                    assertProtocolCompat(manifestToStore);
                    assertPlatformRelease(manifestToStore);
                    // ADR-0141 D2 — and the SAME pre-install dependency check,
                    // through the one predicate, before the registry write:
                    // this arm is an install act exactly as the primitive is.
                    assertDeclaredDependencies({
                        delivered: [manifestToStore],
                        getInstalled: (id) => registry.getPackage(id) as InstalledDependencyRecord | undefined,
                    });
                    // [#23972] The same origin the protocol primitive stamps:
                    // a package installed through this door is authored.
                    pkg = registry.installPackage(manifestToStore, 'authored', settings);
                }
            } catch (err) {
                // [#21727] The protocol refusal's typed carrier, recognised
                // BEFORE the generic catch: the #9585 `FlowActionRefusal`
                // idiom (`domains/actions.ts`), ruled for this card by triage.
                // The shared `resolveThrownHttpError` builds `details` from a
                // closed list that drops a thrown `.diagnostic` (#8016, #9106,
                // #9585), so this branch carries ADR-0087 D1's structured
                // diagnostic itself. Every other throw rethrows to the generic
                // catch unchanged.
                if (isProtocolIncompatibleError(err)) {
                    // [#21762] The shared answer, in this door's envelope:
                    // `code` rides `details` into the promotion slot, so it
                    // lands in `error.code` (ADR-0112 D5) and `error.details`
                    // carries the answer's five members and nothing else.
                    const refusal = protocolIncompatibleAnswer(err);
                    return {
                        handled: true,
                        response: deps.error(refusal.message, refusal.status, { code: refusal.code, ...refusal.details }),
                    };
                }
                // `engines.platform` is not met: the two versions are in
                // `details`, which the shared resolver would drop.
                if (isPlatformIncompatibleError(err)) {
                    const refusal = platformIncompatibleAnswer(err);
                    return {
                        handled: true,
                        response: deps.error(refusal.message, refusal.status, { code: refusal.code, ...refusal.details }),
                    };
                }
                // ADR-0141 D2's refusal, recognised the same way and for the
                // same reason: the shared resolver would pass its `issues`
                // through but drop the per-entry facts (`unmet`) a Console
                // renders its text from. Both arms above reach it — the
                // primitive throws it, and the fallback runs the same check.
                if (isDependencyMissingError(err)) {
                    const refusal = dependencyMissingAnswer(err);
                    return {
                        handled: true,
                        response: deps.error(refusal.message, refusal.status, { code: refusal.code, ...refusal.details }),
                    };
                }
                // [#40601] The primitive's platform-marker refusal (judged on
                // the namespace the package ends up holding), recognised the
                // same way and for the same reason: the shared resolver drops
                // `details.marker` / `details.markers`, which this door's own
                // check above answers with.
                if (isPlatformReservedMarkerError(err)) {
                    return {
                        handled: true,
                        response: deps.error(err.message, 400, { code: 'INVALID_REQUEST', ...err.details }),
                    };
                }
                throw err;
            }
            // [#18058 → #18877] HONOUR `enableOnInstall`, which this door declared
            // and ignored. `PackageInstallRequestSchema` has carried
            // `enableOnInstall` since it was written, the first-party SDK SENDS
            // it (`client.packages.install(m, { enableOnInstall: false })`,
            // pinned in `client.test.ts`), and NO server-side handler read the
            // key — an author switched it off and the runtime installed the
            // package enabled anyway, silently. That is «declared ≠ enforced» on
            // a published option, the exact shape Prime Directive #10 refuses.
            //
            // ⭐ [#18877] 「缺省 = 保持，有旗 = 设置」 — the install contract, ruled
            // in maintainer batch #157 item 5 letter C. BOTH arms of the flag
            // now move the registry, through the SAME calls
            // `PATCH /packages/:id/enable` and `PATCH /packages/:id/disable`
            // use, and an ABSENT flag makes NO lifecycle call at all:
            //
            //   true    ⇒ enablePackage    (the flag is the author's request,
            //                               and on an existing row nothing else
            //                               will enable it any more —
            //                               `installPackage` preserves the row's
            //                               state since #18877)
            //   false   ⇒ disablePackage
            //   absent  ⇒ nothing; the row the registry returned stands
            //
            // ⚠️ The `true` arm is not decoration. Before #18877 it needed no
            // flip because `installPackage` restamped every row `enabled` on
            // overwrite; now that the row's own lifecycle state is carried over,
            // dropping this arm would silently stop honouring `true` on exactly
            // the path an upgrade takes — the same «declared ≠ enforced» defect
            // #18058 closed, pointing the other way.
            //
            // ⚠️ Read from the PARSED WRAPPED request alone (#19328). In the
            // BARE form the key would be a manifest key, which `ManifestSchema`'s
            // strict close refuses by name — so a bare body carrying the key
            // never reaches this line, and every bare body that does reach it
            // is 「缺省」: it preserves.
            //
            // ⭐ The parse is what makes the three states exact. Read off the
            // raw body, `enableOnInstall: 'false'` was a string that matched
            // neither arm below and fell through to 「缺省」 — a fresh id
            // installed ENABLED against the caller's spelled intent. The
            // declaration types the key `z.boolean().optional()`, so that body
            // is refused above and every value that reaches here is `true`,
            // `false`, or absent.
            //
            // ⚠️ `=== true` / `=== false`, never a truthiness test and never a
            // `??` default: the THREE states of this key are the contract, and
            // collapsing absent into either one is the defect #18877 fixed. The
            // declaration carries no `.default()` for the key, so absence
            // survives the parse and is read as absence.
            const requestedEnabled = request?.enableOnInstall;
            let installLifecycleRefusal: string | undefined;
            if (requestedEnabled === true) {
                // [#30756] The same refusal as `PATCH /packages/:id/enable`,
                // asked of the state the install just left: only an overwrite
                // of a DISABLED row reaches it (the scan is empty for a package
                // that is not disabled). The install itself has landed, so the
                // package stays DISABLED (the row and the state file below
                // follow `pkg.enabled`) and the door answers the refusal
                // instead of a 201 that claims an enable.
                const dependents = readEnableDependentRules(registry, pkgId);
                if (dependents.length > 0) {
                    installLifecycleRefusal = enableDependentRulesMessage(
                        `Package '${pkgId}' was installed and stays disabled: \`enableOnInstall: true\` cannot enable it`,
                        dependents,
                    );
                } else {
                    const enabled = registry.enablePackage(pkgId);
                    if (enabled) pkg = enabled;
                    await summaryRefreshSettled(qlService);
                }
            } else if (requestedEnabled === false) {
                // [#30379 ruling A, contract review should-fix] The same refusal
                // as `PATCH /packages/:id/disable`, asked of the state the
                // install just left: an overwrite of an enabled package that
                // asks to come back disabled would withhold its extension
                // fields from rules that stay active, and every write to their
                // objects would be refused. The install itself has landed, so
                // the package stays ENABLED (the row, the registry and the
                // state file below all follow `pkg.enabled`) and the door
                // answers the refusal instead of a 201 that claims a disable.
                // [delta review, must-fix 3] Asked ONLY on an overwrite of a row
                // that was enabled before this install: a fresh install, a
                // reinstall after a delete and an overwrite of a disabled row
                // withhold nothing served, and land disabled as asked.
                const dependents = overwritesEnabledRow ? readDisableDependentRules(registry, pkgId) : [];
                if (dependents.length > 0) {
                    installLifecycleRefusal = disableDependentRulesMessage(
                        `Package '${pkgId}' was installed and stays enabled: \`enableOnInstall: false\` cannot disable it`,
                        dependents,
                    );
                } else {
                    const disabled = registry.disablePackage(pkgId);
                    if (disabled) pkg = disabled;
                }
            }
            // ⭐ The DURABLE half, and it follows THE ROW THIS DOOR RETURNED —
            // never the request's intent. Written unconditionally rather than
            // only on the overwrite path: "was this id installed a moment ago"
            // is not the question — "does the durable record agree with the row
            // this door just returned" is, and that is one call either way.
            //
            // Both directions of that disagreement are silent durability
            // defects of the kind Prime Directive #10 and the degradation-log
            // rules name — correct on the wire, wrong after a restart — and
            // persisting the REQUEST closes only the first:
            //
            //   ① answered `enabled: true`, disk still says disabled. `POST
            //     /packages` is a CREATE an already-installed id reaches
            //     through `overwrite`, so the id may already be listed from an
            //     earlier install. The next boot re-installs it DISABLED.
            //     (`DELETE /packages/:id` did not clear this record either,
            //     until #18877's item 3 below made the delete arm do it.)
            //   ② answered `enabled: false`, disk cleared. A flag-absent install
            //     of a package an operator disabled before a restart returned
            //     `enabled: false` while the request's presumed intent erased
            //     the disable from disk. The next boot brought it back ENABLED.
            //
            // `pkg.enabled` is the one value that cannot be out of step with
            // either, because it IS the row being served. It is read AFTER the
            // flag arms above, and on both install arms it is the registry's own
            // `InstalledPackage` (the protocol service returns `{ package }`
            // straight out of `registry.installPackage`), so `=== false` is
            // `!pkg.enabled` on every reachable row — the spelling only keeps a
            // degenerate rowless return from writing a disable nobody asked for.
            //
            // ⭐ [#18877] This is also why the 「缺省 = 保持」 rule needs no second
            // durable rule. The row now carries the preserved state, and the
            // disk follows the row, so 「保持」 reaches disk for free — a
            // flag-absent overwrite re-writes the same value the operator's last
            // explicit action left there. #18058's «每一次 install 都持久化它返回
            // 的状态» is unchanged; what changed is which state that is.
            //
            // Best-effort: the in-memory install already succeeded, so a
            // state-store failure must not turn a 201 into a 500. [#30962] A
            // host store's refusal is logged at `error` instead
            // (`writePackageStateAfterChange`); only the enable and disable
            // doors, which write before they switch, answer it.
            const rowDisabled = pkg?.enabled === false;
            try {
                await writePackageStateAfterChange(deps, _context, pkgId, rowDisabled);
            } catch (err) {
                console.warn('[handlePackages] failed to persist enableOnInstall', { id: pkgId, disabled: rowDisabled, error: (err as Error)?.message });
            }
            // [#33302] The install has landed in the registry (the row this
            // door returns), so announce it the way the marketplace
            // install-local door announces a hot install. On BOTH answers
            // below: a lifecycle refusal refuses the `enableOnInstall` switch
            // only, never the install, whose row is already served.
            await announcePackageReload(deps, _context, pkgId, 'installed');
            if (installLifecycleRefusal !== undefined) {
                return {
                    handled: true,
                    response: deps.error(
                        installLifecycleRefusal,
                        PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.status,
                        { code: PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.code },
                    ),
                };
            }
            const res = deps.success(await servedPackage(deps, _context, pkg));
            res.status = 201;
            return { handled: true, response: res };
        }

        // PATCH /packages/:id/enable
        if (parts.length === 2 && parts[1] === 'enable' && m === 'PATCH') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Enabling package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Enabling package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, `Enabling package "${id}"`);
            if (oneReplica) return oneReplica;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#30962] The state store FIRST, the registry second: a host store
            // that refuses leaves the package exactly as it was, and the door
            // answers the refusal (`hostPackageStateRefused`). The file keeps
            // its best-effort `warn`, as before.
            if (!registry.getPackage(id)) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            // [#30756, the mirror of #30379 ruling A] A rule the enable would
            // put into service that reads a field a disabled package withholds
            // refuses the enable: the rule validator fails closed on a field its
            // object does not serve, so every write to that object would be
            // refused for as long as the field's package stays off. Asked
            // BEFORE the state write and `enablePackage`, so a refused enable
            // leaves the row, the served objects and the environment's stored
            // state exactly as they were. Same code and wire pair as the
            // disable door: the refused state is the same one, a disabled
            // package's withheld field under an active rule.
            const dependents = readEnableDependentRules(registry, id);
            if (dependents.length > 0) {
                return {
                    handled: true,
                    response: deps.error(
                        enableDependentRulesMessage(`Package '${id}' cannot be enabled`, dependents),
                        PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.status,
                        { code: PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.code },
                    ),
                };
            }
            try {
                await writePackageState(deps, _context, id, false);
            } catch (err) {
                if (err instanceof HostPackageStateRefusal) return hostPackageStateRefused(deps, err, 'enabled');
                console.warn('[handlePackages] failed to persist enable state', { id, error: (err as Error)?.message });
            }
            // [#33302] Whether this enable puts the package back into service,
            // read by the registry's own predicate before it switches (the one
            // `enablePackage` asks before telling its enable listeners). The
            // registry view the contract declares does not carry it; a registry
            // that cannot say is announced to, since every subscriber is
            // idempotent.
            const isPackageDisabled = (registry as { isPackageDisabled?: (packageId: string) => boolean }).isPackageDisabled;
            const wasDisabled = typeof isPackageDisabled !== 'function' || isPackageDisabled.call(registry, id) === true;
            const visibilityBefore = servedDefaultVisibilities(registry);
            const pkg = registry.enablePackage(id);
            if (!pkg) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            await summaryRefreshSettled(qlService);
            await reconcileChangedDefaultVisibilities(deps, _context, registry, visibilityBefore, id);
            // [#33302] A disabled package's positions, flows and other items
            // serve again from here on: announce it, as the install door does.
            // An enable of a package already enabled changes nothing served,
            // so it announces nothing.
            if (wasDisabled) await announcePackageReload(deps, _context, id, 'enabled');
            return { handled: true, response: deps.success(await servedPackage(deps, _context, pkg)) };
        }

        // PATCH /packages/:id/disable
        if (parts.length === 2 && parts[1] === 'disable' && m === 'PATCH') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Disabling package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Disabling package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, `Disabling package "${id}"`);
            if (oneReplica) return oneReplica;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#7560] ADR-0070: a platform package is not the operator's to
            // switch off. BEFORE `disablePackage`, and before
            // `setPackageDisabled` writes the choice to disk — a disable that
            // lands is not undone by a restart, it is REPLAYED by one.
            // [#28117] One exemption, for THIS verb only: a module of an
            // installed app is the customer admin's to switch off
            // ({@link isDisableableAppModule}). Every other door below still
            // asks `requireWritablePackage` alone, so the module stays
            // read-only for authoring. [#28318] Asked through
            // `isDisableablePackage`, the predicate the read doors serve as
            // `disableable`, so the row's verdict and this door cannot differ.
            // [#40333, ADR-0146 D3 merge question 21] The organization
            // customization package is writable and never disabled: refused
            // `409` here, ahead of the read-only test, which would admit it.
            const orgRefused = refuseOrganizationCustomizationAct(deps, qlService, id, 'disable');
            if (orgRefused) return orgRefused;
            const readOnly = isDisableablePackage(qlService, id)
                ? null
                : requireWritablePackage(deps, qlService, id, 'disable');
            if (readOnly) return readOnly;
            // [#30379 ruling A, ADR-0141 Open items 4] An enabled dependent
            // refuses the disable: a validation rule of any enabled package
            // (declared dependent or not, an app's `.custom` pair included)
            // that reads a field this package adds through `objectExtensions`
            // would refuse every write to its object once the field is
            // withheld. Asked after the read-only check and BEFORE
            // `disablePackage` and `setPackageDisabled`, so a refused disable
            // leaves the row, the served objects and the environment's state
            // file exactly as they were. The message names every rule; the
            // refusal carries no `error.details` beyond the code.
            const dependents = readDisableDependentRules(registry, id);
            if (dependents.length > 0) {
                return {
                    handled: true,
                    response: deps.error(
                        disableDependentRulesMessage(`Package '${id}' cannot be disabled`, dependents),
                        PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.status,
                        { code: PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE.code },
                    ),
                };
            }
            // [#30962] The state store FIRST, the registry second, exactly as
            // the enable door above: a host store that refuses leaves the
            // package enabled and served, and the door answers the refusal.
            if (!registry.getPackage(id)) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            try {
                await writePackageState(deps, _context, id, true);
            } catch (err) {
                if (err instanceof HostPackageStateRefusal) return hostPackageStateRefused(deps, err, 'disabled');
                console.warn('[handlePackages] failed to persist disable state', { id, error: (err as Error)?.message });
            }
            // [#33527] Whether this disable takes the package out of service,
            // read by the registry's own predicate before it switches — the
            // enable door's reading, mirrored. A registry that cannot say is
            // announced to, since every subscriber is idempotent.
            const isPackageDisabled = (registry as { isPackageDisabled?: (packageId: string) => boolean }).isPackageDisabled;
            const wasEnabled = typeof isPackageDisabled !== 'function' || isPackageDisabled.call(registry, id) !== true;
            const visibilityBefore = servedDefaultVisibilities(registry);
            const pkg = registry.disablePackage(id);
            if (!pkg) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            await reconcileChangedDefaultVisibilities(deps, _context, registry, visibilityBefore, id);
            // [#33527] The registry no longer serves the package's flows and
            // other items, but a subscriber that bound them keeps them until it
            // re-reads: announce the withdrawal, as the install-local door
            // announces an uninstall. A disable of a package already disabled
            // changes nothing served, so it announces nothing.
            if (wasEnabled) await announcePackageReload(deps, _context, id, 'disabled');
            return { handled: true, response: deps.success(await servedPackage(deps, _context, pkg)) };
        }

        // POST /packages/:id/publish → publish package metadata
        if (parts.length === 2 && parts[1] === 'publish' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Publishing package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Publishing package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#22113] ADR-0070 D2: a code or installed package is read-only, so
            // this door refuses it BEFORE `publishPackage`, which would otherwise
            // snapshot and re-register the package's items as published (measured:
            // a platform package's objects, and the showcase's capabilities, at
            // 200). The metadata service has no package-kind concept to refuse
            // with; the door's one predicate does. An organization overlay draft
            // on a code package is not published here: it is a `sys_metadata` row
            // the protocol publishes through `publish-drafts` and the per-item
            // publish door, neither of which passes this branch.
            const readOnly = requireWritablePackage(deps, qlService, id, 'publish'); if (readOnly) return readOnly;
            const metadataService = await deps.getService(_context, CoreServiceName.enum.metadata);
            if (metadataService && typeof (metadataService as any).publishPackage === 'function') {
                // [ADR-0150 D6, child K] A namespace never equals an object
                // name: every object this publish makes live is judged against
                // the installed packages' namespaces and its own package's
                // `NS_custom` BEFORE `publishPackage` runs — the protocol's
                // publish doors' judge and envelope (`NAMESPACE_CONFLICT` /
                // 422). The metadata service has no manifest, so the refusal is
                // this door's, as `WRITABLE_PACKAGE_REQUIRED` above is.
                try {
                    refuseNamespaceObjectNameClashes(qlService, await packageObjectNames(metadataService, id), id);
                } catch (e) {
                    return { handled: true, response: deps.errorFromThrown(e, 422) };
                }
                const result = await (metadataService as any).publishPackage(id, body || {});
                return { handled: true, response: deps.success(result) };
            }
            return { handled: true, response: deps.error('Metadata service not available', 503) };
        }

        // POST /packages/:id/publish-drafts → promote every pending DRAFT
        // bound to the package to active in one shot ("publish whole app",
        // ADR-0033). Routes through protocol.publishPackageDrafts (which
        // reuses the per-item publish primitive) — no metadata service
        // dependency, unlike /publish above.
        if (parts.length === 2 && parts[1] === 'publish-drafts' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Publishing the drafts of package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Publishing the drafts of package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.publishPackageDrafts === 'function') {
                // [#26708] An id no installed package has is refused BEFORE
                // anything is published — see `packageIsUnknown`. After the
                // capability probe, as its siblings: a host that cannot
                // publish answers 501 whatever id it is asked about.
                if (packageIsUnknown(registry, id)) {
                    return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
                }
                // [#28452] The note is parsed with the declaration's own
                // member, `PublishPackageDraftsRequestSchema.shape.message`,
                // and a note it refuses (a number, an object, an array,
                // `null`) is refused here `400` (`VALIDATION_ERROR`, derived
                // from the status as the install door's legs derive it) before
                // anything is published. It used to be dropped, so the publish
                // went ahead and every history row recorded the default note,
                // and the caller never learnt its note was ignored.
                //
                // ⛔ Only `message` is judged here. `backfill`, like `items`, keeps its one
                // refusal, the protocol's shape judgement below (same status,
                // code and `issues[]` as before); parsing it here too would be a
                // second judge with a second sentence. Unknown keys are not
                // read at all, so a body `actor` (the SDK's deprecated
                // `opts.actor`) still publishes. Placed beside that backfill
                // judgement, after the 404, so both body-member refusals sit at
                // one point of the door's order.
                //
                // [#28541] A body that is present and is not a JSON object (an
                // array, a string, a number, a boolean) has no member to read,
                // so it used to publish with the default note. It is refused
                // first, with the declaration's own whole-body issue and the
                // same status as the note refusal. "No body" stays a publish
                // with no note: the transport hands an absent or empty body as
                // `{}`, and an in-process caller or a JSON `null` as
                // `undefined` / `null`, and none of those is refused here.
                if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
                    const declaredBody = PublishPackageDraftsRequestSchema.safeParse(body);
                    if (!declaredBody.success) {
                        const located = declaredBody.error.issues
                            .map((issue) => `${issue.path.map(String).join('.') || '(body)'}: ${issue.message}`)
                            .join('; ');
                        return {
                            handled: true,
                            response: deps.error(
                                `Invalid publish-drafts body — ${located}. Nothing was published: the body is a JSON `
                                + 'object, { "message"?: string, "items"?: [...], "backfill"?: [...] }; send one, or send no body to '
                                + 'publish with the sentence naming the package as the note.',
                                400,
                            ),
                        };
                    }
                }
                const declaredMessage = PublishPackageDraftsRequestSchema.shape.message.safeParse(body?.message);
                if (!declaredMessage.success) {
                    const located = declaredMessage.error.issues
                        .map((issue) => `message: ${issue.message}`)
                        .join('; ');
                    return {
                        handled: true,
                        response: deps.error(
                            `Invalid publish-drafts body — ${located}. Nothing was published: \`message\` is the `
                            + 'change note every history row of this publish records; send it as a string, or leave '
                            + 'it out to record the sentence naming the package.',
                            400,
                        ),
                    };
                }
                try {
                    // [ADR-0146 D1] Who published: the identity this request
                    // was authorized as, never a name the body supplies — see
                    // `resolvePackageWriteActor`. A body `actor` is ignored.
                    const actor = resolvePackageWriteActor(_context);
                    const result = await protocol.publishPackageDrafts({
                        packageId: id,
                        ...(actor !== undefined ? { actor } : {}),
                        // [ADR-0146 D1] The author's change note: the package
                        // commit and every item history row this publish writes
                        // carry it. The parsed value: a string, or absent.
                        ...(declaredMessage.data !== undefined ? { message: declaredMessage.data } : {}),
                        // [#24253] Passed through as sent: the protocol judges
                        // its shape and what it names, and refuses the whole
                        // request before anything is published.
                        ...(body?.backfill !== undefined ? { backfill: body.backfill } : {}),
                        // [#47009] …and so is the list of drafts to publish.
                        ...(body?.items !== undefined ? { items: body.items } : {}),
                        // [#32656] The languages the findings' `userMessage` is
                        // composed in: the request's locale, then the workspace
                        // default, off THIS caller's execution context.
                        userTextLocales: userTextLocalesOf(_context?.executionContext),
                        // THIS caller's execution context, never a system one:
                        // the backfill writes run as it, and [#25484] so do the
                        // build probes' dashboard-widget reads — the renderer's
                        // path, so a widget the caller can read is not reported
                        // broken and one the caller cannot read still is.
                        ...(_context?.executionContext !== undefined
                            ? { context: _context.executionContext }
                            : {}),
                    });
                    // Publishing a `seed` draft is what actually loads its
                    // rows. The objectql protocol now batch-applies seeds
                    // inside `publishPackageDrafts` itself (so EVERY publish
                    // path — incl. the per-ref REST publish — materializes
                    // data) and reports under `seedApplied`. Only fall back
                    // to the route-level apply for custom protocols that
                    // don't self-apply — never run both, or an externalId-less
                    // seed would double-insert.
                    if ((result as any)?.seedApplied === undefined) {
                        try {
                            const seedNames = ((result as any)?.published ?? [])
                                .filter((p: any) => p?.type === 'seed')
                                .map((p: any) => p.name as string);
                            if (seedNames.length > 0) {
                                (result as any).seedApplied = await applyPublishedSeeds(deps, 
                                    seedNames,
                                    _context,
                                    id,
                                );
                            }
                        } catch (e: any) {
                            // [#8443] ADR-0112: `seedApplied.error` rides on a
                            // **200** publish response as DATA, so no HTTP
                            // boundary's 5xx message withhold can reach it —
                            // the same argument #8333's P9 makes about this
                            // door's twin inside `metadata-protocol`, which
                            // this fallback is a second copy of. Measured on
                            // `origin/main` before the change: the loader's
                            // dependency-graph read (`metadata.getObject`) is
                            // unguarded, so a `sys_metadata` outage escaped
                            // `applyPublishedSeeds` and this catch answered
                            // `"error": "SQLITE_ERROR: no such table:
                            // sys_metadata"` on a 200.
                            //
                            // The rule is IMPORTED, never re-spelled: quote the
                            // caught sentence only when the error declared
                            // itself a 4xx client refusal. The other population
                            // this catch receives — a malformed seed body —
                            // declares itself 422 at the `safeParse` inside
                            // `applyPublishedSeeds`, so the author still gets
                            // the curated issue summary.
                            (deps.logger ?? console).warn(
                                `[handlePackages] seed apply failed: ${e?.message ?? e}`,
                            );
                            // [#30429] A load that threw mid-batch still reports
                            // what it wrote, read off the error exactly as
                            // `metadata-protocol`'s catch reads it: the counts
                            // (finished datasets plus the one that threw), the
                            // object that stopped it, and `landed` for the
                            // datasets that finished, through the same
                            // projection. No reading (no load ran) means nothing
                            // was written: zero counts, `landed` absent.
                            const written = seedLoadPartialWrites(e);
                            const failure = clientFacingFailureText(e, 'seed apply failed');
                            (result as any).seedApplied = {
                                success: false,
                                inserted: written?.inserted ?? 0,
                                updated: written?.updated ?? 0,
                                error: written?.failedObject
                                    ? `seed apply stopped at the seed for object '${written.failedObject}': ${failure}`
                                    : failure,
                                ...(written ? { landed: seedAppliedLanded(written.finished) } : {}),
                                // [#10524] The declared 422's structured
                                // findings ride beside the headline `error` —
                                // `seedRequestValidationError`'s message is a
                                // one-sentence headline now, and `issues` is
                                // where the per-key prose reaches the author.
                                // `issues` is structured authoring feedback
                                // only the declared refusal attaches; no
                                // driver error carries it (the #8441
                                // measurement), so this routes nothing
                                // undeclared around the withhold above.
                                ...(Array.isArray((e as any)?.issues)
                                    ? { issues: (e as any).issues }
                                    : {}),
                            };
                        }
                    }
                    // ADR-0045 §3: "Publish" makes the package live AND visible.
                    // A materialized (additive) build has no drafts left to
                    // promote — its app sits at `_unpublished: true` awaiting the
                    // visibility flip. Clear the gate on every unpublished app
                    // bound to this package so ONE publish verb serves both
                    // regimes (the caller never needs to know how the package was
                    // built). Best-effort: a custom protocol without the meta
                    // primitives keeps plain draft-publish semantics.
                    //
                    // ⛔ #4829 — the gate is `_unpublished`, the MACHINE-managed
                    // key, and this is the point that clears it. It used to be
                    // `hidden`, which also means "keep out of the App Switcher"
                    // to every author — so publishing a package silently rewrote
                    // a presentation choice, and the REST gate reading the same
                    // flag 404'd the built-in `account` app for every non-builder.
                    // `hidden` is now never read or written here.
                    //
                    // #5242 — `flipped` and its result assignment live OUTSIDE
                    // this try. A name is pushed only AFTER its `saveMetaItem`
                    // resolved, so at any moment the list is exactly "what is
                    // already flipped on disk". When app k of N throws, the k-1
                    // that DID persist are a fact the caller must be told about:
                    // accumulating inside the try and assigning after the loop
                    // discarded them with the stack, so the response claimed
                    // nothing happened for apps that had already changed state,
                    // and the 'metadata:reloaded' announce below — which reads
                    // `unhiddenApps` — skipped them too, leaving boot-cached
                    // consumers stale until the next restart.
                    //
                    // The RESPONSE field keeps its `unhiddenApps` / `unhideError`
                    // spelling deliberately and PERMANENTLY: it is a wire contract
                    // read by the objectui Publish button, and renaming it here —
                    // in a repo that cannot verify or update that consumer — would
                    // be a silent break of the exact kind #4829 is about. A
                    // lockstep rename was once planned to ride the objectui
                    // follow-up card, together; #6955 measured that "together" out
                    // rather than in — the server still emits these names and
                    // objectui reads neither field anywhere (zero grep hits
                    // repo-wide) — so the PM ratified "not at all" as option A:
                    // renaming a zero-reader diagnostic payload buys no capability
                    // (startup-scope discipline). If the vocabulary is ever worth
                    // tidying on its own merits, that is a standalone
                    // producer-side rename card (option B), not a rider on this
                    // one.
                    //
                    // [#7018 / the #6190 ruling, Option A] this flip carries
                    // no organization — every metadata write lands env-wide
                    // (ADR-0131 D6), on the
                    // very row boot hydrates and the App Switcher reads. An
                    // org-scoped flip was a phantom: the app looked published for
                    // the life of the process and went back to `_unpublished:
                    // true` on the next restart, because the env-wide row it left
                    // untouched is the only one cold boot loads. The
                    // `getMetaItems` read below is env-wide for the same
                    // reason, and by construction: [ADR-0131 D6] every
                    // metadata read is environment → code, and this route
                    // hands it no organization at all.
                    //
                    // ⛔ Dropping it is the REPAIR, not an oversight to undo.
                    // An org-scoped `app` row is an unhydratable phantom —
                    // `loadMetaFromDb` walks past it, and
                    // `reportUnhydratableOrgScopedRows` exists to say so — so
                    // an org-aware read here would resurrect rows that vanish
                    // at the next restart and flip `_unpublished` on them
                    // instead of on the row cold boot hydrates. Read scope and
                    // write scope now answer one question through one registry
                    // flag; ⛔ never "restore" the organization to this read.
                    //
                    // [#32455, ADR-0067 D2] …and only after a publish that
                    // refused nothing: see `PUBLISH_OUTCOMES_THAT_FLIP`. A
                    // refused batch (a pre-flight violation, or a rollback at
                    // a later draft) answered this 200 too, and the flip then
                    // unhid an app the operator kept hidden and announced it.
                    // Skipped, nothing is read or written, `unhiddenApps`
                    // stays absent, and the announce below has nothing of the
                    // flip's to send; the caller already reads the refusal
                    // from `outcome` and `failed[]`, so no log either.
                    const flipped: string[] = [];
                    try {
                        if (
                            PUBLISH_OUTCOMES_THAT_FLIP.has((result as any)?.outcome) &&
                            typeof protocol.getMetaItems === 'function' &&
                            typeof protocol.saveMetaItem === 'function'
                        ) {
                            const appsRes = await protocol.getMetaItems({
                                type: 'app',
                                packageId: id,
                            });
                            const apps: any[] = Array.isArray(appsRes)
                                ? appsRes
                                : Array.isArray((appsRes as any)?.items) ? (appsRes as any).items : [];
                            for (const app of apps) {
                                if (app && typeof app === 'object' && app._unpublished === true && typeof app.name === 'string') {
                                    // `false`, not a delete: ADR-0045 §3 makes
                                    // publish/unpublish symmetric ("unpublish =
                                    // re-hide"), so the gate stays a two-state
                                    // flag rather than a key whose absence has
                                    // to be re-derived. Whatever `hidden` the
                                    // app carries is copied through untouched.
                                    const item: Record<string, unknown> = { ...app, _unpublished: false };
                                    // [#23120, ADR-0010 §3.5] …but not a
                                    // `protection` block. This body is the
                                    // server's, built from the stored row, and
                                    // a row stored before the metadata save door
                                    // refused the block can still carry one: the
                                    // save would be refused with
                                    // `400 VALIDATION_ERROR` and the app left
                                    // `_unpublished`. Only the package loader
                                    // translates the block into a lock, so it
                                    // never bound and dropping it changes no
                                    // verdict. Dropped from this copy only — the
                                    // row the read returned is not mutated.
                                    delete item.protection;
                                    await protocol.saveMetaItem({
                                        type: 'app',
                                        name: app.name,
                                        item,
                                        packageId: id,
                                        ...(actor !== undefined ? { actor } : {}),
                                    });
                                    flipped.push(app.name);
                                }
                            }
                        }
                    } catch (e: any) {
                        // #4754 — ADR-0045's visibility flip is a metadata WRITE
                        // riding on someone else's success. The drafts are already
                        // promoted, so this route answers 200 either way, and
                        // `unhideError` lands in a response body no operator reads.
                        // That is the #4669 shape exactly: the write did not land,
                        // the runtime looks completely healthy, and the loss only
                        // surfaces later as "I published it but the app isn't
                        // there". So it is reported at `error` (AGENTS.md →
                        // "Degradation log levels"), not swallowed.
                        const logger = deps.logger ?? console;
                        // #5242 — a mid-loop failure leaves the package SPLIT: the
                        // apps already saved are visible, the rest are not. Name
                        // BOTH halves. The old wording asserted "every hidden app
                        // is still stored hidden", which is plainly false once any
                        // flip persisted, and it left the operator to infer
                        // "nothing changed" from a bare failure line.
                        const stillUnpublished = flipped.length > 0
                            ? `the flip stopped PARTWAY — ${flipped.length} app(s) DID flip and are stored published ` +
                              `(${flipped.join(', ')}; they are reported under \`unhiddenApps\` and were announced for ` +
                              `re-sync), while every REMAINING unpublished app bound to it`
                            : `every unpublished app bound to it`;
                        logger.error(
                            `[Packages] publish-drafts: the ADR-0045 visibility flip FAILED for package '${id}' — its drafts ARE ` +
                            `published and live, but ${stillUnpublished} is still STORED with \`_unpublished: true\`, so those ` +
                            `apps stay externally unobservable while the publish reports success. Nothing retries this flip. ` +
                            `Re-run POST /packages/${id}/publish-drafts once the cause below is resolved (it is idempotent), or ` +
                            `publish one app directly via PUT /meta/app/<name> with \`{"_unpublished": false}\`. Cause: ` +
                            `${e?.message ?? String(e)}`,
                        );
                        // [#8516] ADR-0112, the PAYLOAD half — the `logger.error`
                        // above is the other half and is left exactly as it is.
                        // `unhideError` rides the same **200** publish body as
                        // `seedApplied` (#8443), as DATA, so no HTTP boundary's
                        // 5xx message withhold can reach it: the disclosure has
                        // to be closed here, at the producer.
                        //
                        // Measured on `origin/main` before the change, through
                        // this door with a `sys_metadata` outage under
                        // `getMetaItems`: `"unhideError": "SQLITE_ERROR: no such
                        // table: sys_metadata"` on a 200. Same text from a
                        // mid-loop `saveMetaItem` failure, there alongside the
                        // `unhiddenApps: ["crm"]` half-flip report.
                        //
                        // The rule is IMPORTED, never re-spelled: quote the
                        // caught sentence only when the error declared itself a
                        // 4xx client refusal. The authored population this catch
                        // receives is NOT blanked by that — `saveMetaItem`'s
                        // refusals all declare 4xx (`NOT_OVERRIDABLE`/403,
                        // `ITEM_LOCKED`/403, `OBJECT_OVERLAY_PACKAGE_MISMATCH`/422,
                        // the org and destructive-change refusals), so a locked
                        // or non-overridable app still tells its publisher which
                        // app and why, verbatim. That was measured too, not
                        // assumed.
                        (result as any).unhideError = clientFacingFailureText(e, 'visibility flip failed');
                    }
                    // Assigned on BOTH paths — clean completion and mid-loop
                    // failure alike. On the failure path it rides ALONGSIDE
                    // `unhideError`: together they say what did flip and that
                    // something did not, which is the honest report. It must
                    // stay ABOVE the announce block, which reads this field.
                    if (flipped.length > 0) (result as any).unhiddenApps = flipped;
                    // A publish promoted drafts to active (or published an additive
                    // app) at RUNTIME — but boot-cached consumers still hold the
                    // pre-publish view. The load-bearing one is the automation
                    // engine: a record-triggered flow authored + published in the
                    // Studio does NOT bind its trigger (record-change automations
                    // never fire) until the next restart. Announce
                    // 'metadata:reloaded' — the same signal a dev artifact reload
                    // fires (MetadataPlugin._reloadAndAnnounce) — so subscribers
                    // re-sync WITHOUT a restart. #2560 covers the cold-boot bind;
                    // this covers publish-while-running. `this.kernel.context` is
                    // the same handle the service resolver uses above. Best-effort:
                    // a subscriber failure must never fail the publish (the drafts
                    // are already live), so it rides the response instead.
                    try {
                        const changed = [
                            ...(((result as any)?.published ?? []) as Array<{ type: string; name: string }>)
                                .map((p) => `${p.type}/${p.name}`),
                            ...(((result as any)?.unhiddenApps ?? []) as string[]).map((n) => `app/${n}`),
                        ];
                        if (changed.length > 0) {
                            await deps.announceKernelEvent(_context, 'metadata:reloaded', { changed });
                        }
                    } catch (e: any) {
                        // [#8516] The same ADR-0112 rule as the visibility flip
                        // above, on the same 200 body — but this site owed BOTH
                        // halves, because it had no log at all. Withholding the
                        // text without adding one would have converted an
                        // over-disclosure into a silent failure: strictly worse.
                        //
                        // `context.trigger` dispatch is PROPAGATING (#5170 /
                        // #5282) — "reporting a propagated failure is the
                        // caller's job" — so whatever a subscriber throws
                        // arrives here unwrapped, and every subscriber of this
                        // event is PLATFORM code doing internal re-sync work
                        // (`resyncFlowsFromProtocol`, `resyncAuthoredHooks` /
                        // `…Actions`, `ingestReloadedObjects`, the authored
                        // translation sync). Measured on `origin/main` before the
                        // change: `"rebindError": "TypeError: Cannot read
                        // properties of undefined (reading 'triggers') at
                        // AutomationPlugin.rebind (/srv/objectstack/packages/
                        // services/service-automation/dist/index.js:412:31)"` on
                        // a 200 — an internal stack frame and a server
                        // filesystem path, quoted to whoever pressed Publish.
                        // Nothing an author can act on, so nothing that is worth
                        // the disclosure; a subscriber that DOES declare a 4xx
                        // refusal still reaches them, by the same positive list.
                        //
                        // `warn`, not `error`, and deliberately: nothing here
                        // claimed to persist and did not — the drafts are
                        // published, the flip is stored. What is lost is an
                        // in-memory re-sync, which is AGENTS.md's own worked
                        // example of a FUNCTIONAL degradation ("a trigger is not
                        // armed"), and the sibling announce of this very event
                        // (`MetadataPlugin._reloadAndAnnounce`) already logs it
                        // at `warn`. Escalating it would be the over-application
                        // that trains everyone to skim `error`.
                        (deps.logger ?? console).warn(
                            `[Packages] publish-drafts: the 'metadata:reloaded' announce FAILED for package '${id}' — the drafts ARE ` +
                            `published and stored, but boot-cached consumers keep the PRE-publish view until this process restarts: a ` +
                            `newly published record-triggered flow does not bind its trigger (it will not fire), an edited ` +
                            `schedule-triggered flow keeps running its old definition, newly declared connectors stay undispatchable, ` +
                            `and authored hooks, actions and translations are not re-synced. Nothing retries this announce. Re-run ` +
                            `POST /packages/${id}/publish-drafts once the cause below is resolved (it is idempotent), or restart the ` +
                            `process to rebuild every subscriber from storage. Cause: ${e?.message ?? String(e)}`,
                        );
                        (result as any).rebindError = clientFacingFailureText(e, 'metadata:reloaded announce failed');
                    }
                    return { handled: true, response: deps.success(result) };
                } catch (e: any) {
                    // Carry spec-validation `issues` (and the real 422 status —
                    // the protocol sets `.status`, not `.statusCode`) through to
                    // the publish surface so failures are field-anchored.
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            return catalogNotImplemented(deps, _context, 'packages_draft_publish_unsupported');
        }

        // POST /packages/:id/discard-drafts → drop every pending DRAFT bound
        // to the package, reverting it to its last published baseline
        // ("abandon all my changes"). NON-destructive: active metadata and
        // physical tables are untouched. Routes through the sys_metadata
        // path (no metadata-service dependency; /revert below shares its
        // per-draft step and asks the metadata service only for a package
        // with no stored row).
        if (parts.length === 2 && parts[1] === 'discard-drafts' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Discarding the drafts of package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Discarding the drafts of package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.discardPackageDrafts === 'function') {
                try {
                    const actor = resolvePackageWriteActor(_context);
                    const result = await protocol.discardPackageDrafts({
                        packageId: id,
                        ...(actor !== undefined ? { actor } : {}),
                    });
                    // The twin of `publish-drafts`' 404: an empty discard is the
                    // answer for a package that exists — see `packageIsUnknown`.
                    if (
                        (result as any)?.discardedCount === 0
                        && (result as any)?.failedCount === 0
                        && packageIsUnknown(registry, id)
                    ) {
                        return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
                    }
                    return { handled: true, response: deps.success(result) };
                } catch (e: any) {
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            return catalogNotImplemented(deps, _context, 'packages_draft_discard_unsupported');
        }

        // ── ADR-0067: package-scoped commit history & rollback ──────────

        // GET /packages/:id/commits → the commit timeline (newest-first).
        if (parts.length === 2 && parts[1] === 'commits' && m === 'GET') {
            // [#23546] The commit trail's own gate: `studio.access`, not the
            // package read cohort's `setup.access`.
            const denied = requireCommitTrailReadCapability(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.listCommits === 'function') {
                try {
                    const commits = await protocol.listCommits({
                        packageId: id,
                    });
                    // An empty trail is the answer for a package that exists —
                    // see `packageIsUnknown`. A trail that outlived its
                    // package's registry entry is still served.
                    if (Array.isArray(commits) && commits.length === 0 && packageIsUnknown(registry, id)) {
                        return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
                    }
                    return { handled: true, response: deps.success({ commits }) };
                } catch (e: any) {
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            return catalogNotImplemented(deps, _context, 'packages_commit_history_unsupported');
        }

        // POST /packages/:id/commits/:commitId/revert → revert ONE commit
        // (ADR-0067). Created artifacts are soft-removed, edited ones are
        // restored to their pre-commit version; the revert is itself a commit.
        //
        // The path's package decides: an unknown `:id` is the sibling doors'
        // 404, and a commit of another package is the protocol's
        // `COMMIT_NOT_FOUND` naming `:id` (it is handed `packageId`), so a
        // commit id copied from the wrong package writes nothing. No
        // `requireWritablePackage` here: the only commits a read-only package
        // carries are its environment overlays' publishes (ADR-0131 D6, the
        // `/publish` door refuses the rest), and undoing one stays open, as
        // `POST /packages/:id/revert` answers a read-only package's stored
        // rows before its own guard.
        if (parts.length === 4 && parts[1] === 'commits' && parts[3] === 'revert' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            const commitId = decodePathSegment(parts[2], 'commit id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Reverting commit "${commitId}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Reverting commit "${commitId}"`, reach: ['drafts', 'items', 'history'], commitId,
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.revertCommit === 'function') {
                if (packageIsUnknown(registry, id)) {
                    return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
                }
                // [ADR-0067 D3] The caller's choice for items changed since
                // the commit (`RevertPackageCommitRequestSchema`). A body that
                // is no object, and every member the schema does not declare,
                // is read as before: not at all.
                const choice = RevertPackageCommitRequestSchema.safeParse(
                    body && typeof body === 'object' && !Array.isArray(body) ? body : {},
                );
                if (!choice.success) {
                    const located = choice.error.issues
                        .map((issue) => `${issue.path.map(String).join('.') || '(body)'}: ${issue.message}`)
                        .join('; ');
                    return {
                        handled: true,
                        response: deps.error(
                            `Invalid revert body — ${located}. Nothing was reverted: the body is `
                            + '{ "laterEdits"?: "keep" | "replace", "findingSet"?: string }.',
                            400,
                        ),
                    };
                }
                try {
                    const actor = resolvePackageWriteActor(_context);
                    const result = await protocol.revertCommit({
                        commitId,
                        packageId: id,
                        ...(actor !== undefined ? { actor } : {}),
                        ...(choice.data.laterEdits !== undefined ? { laterEdits: choice.data.laterEdits } : {}),
                        ...(choice.data.findingSet !== undefined ? { findingSet: choice.data.findingSet } : {}),
                    });
                    return { handled: true, response: deps.success(result) };
                } catch (e: any) {
                    // [ADR-0067 D3] The confirmation refusal, recognised by
                    // its declared details BEFORE the generic catch: the
                    // shared `resolveThrownHttpError` builds `details` from a
                    // closed list and would drop the findings a caller chooses
                    // by. `code` rides `details` into the promotion slot.
                    const asks = e?.status === 409 ? CommitRevertConfirmationDetailsSchema.safeParse(e?.details) : undefined;
                    if (asks?.success) {
                        return { handled: true, response: deps.error(e.message, 409, { code: e.code, ...asks.data }) };
                    }
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            return catalogNotImplemented(deps, _context, 'packages_commit_revert_unsupported');
        }

        // POST /packages/:id/rollback  body { commitId } → roll the package
        // back THROUGH every commit newer than `commitId` (ADR-0067). The
        // path's package decides, as for the per-commit revert above.
        if (parts.length === 2 && parts[1] === 'rollback' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Rolling back package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Rolling back package "${id}"`, reach: ['drafts', 'items', 'history'],
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.rollbackToPackageCommit === 'function') {
                if (!body?.commitId) {
                    return { handled: true, response: deps.error('Body { commitId } is required', 400) };
                }
                if (packageIsUnknown(registry, id)) {
                    return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
                }
                try {
                    const actor = resolvePackageWriteActor(_context);
                    const result = await protocol.rollbackToPackageCommit({
                        commitId: String(body.commitId),
                        packageId: id,
                        ...(actor !== undefined ? { actor } : {}),
                    });
                    return { handled: true, response: deps.success(result) };
                } catch (e: any) {
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            return catalogNotImplemented(deps, _context, 'packages_commit_rollback_unsupported');
        }

        // POST /packages/:id/revert → revert package to last published state
        if (parts.length === 2 && parts[1] === 'revert' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Reverting package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Reverting package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#22090] A package's members live in one of two places, and each
            // is reverted by the service that holds it. A Studio-authored
            // package is `sys_metadata` rows bound by `package_id` — the rows
            // discard-drafts reads — which the metadata service's in-memory
            // registry never holds, so asking only that service answered 404
            // "No metadata items found" for a package with published items and
            // a pending draft. The protocol is asked FIRST: it reverts the
            // stored members (or refuses a never-published package with the
            // declared 409), and answers `stored: false` when the package has no
            // stored row, leaving the metadata service's revert below to answer
            // exactly as it always has — a code-shipped package, an unknown id.
            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.revertStoredPackage === 'function') {
                try {
                    const stored = await protocol.revertStoredPackage({
                        packageId: id,
                    });
                    if (stored.stored) return { handled: true, response: deps.success({ success: true }) };
                } catch (e: any) {
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            // [#22113] ADR-0070 D2: a code or installed package has nothing of its
            // own to revert, so it is refused here, AFTER the protocol's stored-row
            // answer above. A stored row bound to it (an organization overlay
            // draft) is still answered by the protocol, exactly as before; only the
            // metadata service's revert of the package's shipped items is refused.
            // "Has never been published" would point the caller at publishing,
            // which the publish door above refuses for the same package.
            const readOnly = requireWritablePackage(deps, qlService, id, 'revert'); if (readOnly) return readOnly;
            const metadataService = await deps.getService(_context, CoreServiceName.enum.metadata);
            if (metadataService && typeof (metadataService as any).revertPackage === 'function') {
                await (metadataService as any).revertPackage(id);
                return { handled: true, response: deps.success({ success: true }) };
            }
            return { handled: true, response: deps.error('Metadata service not available', 503) };
        }

        // GET /packages/export → [#28914] the deployment's whole ontology as
        // installable packages, in one read (`PackageExportBundleSchema`).
        // Matched here, ahead of `GET /packages/:id`: `export` is never a
        // package id (`MANIFEST_ID_PATTERN` needs two dot-separated segments),
        // so the path shadows no package. See {@link assemblePackageExportBundle}.
        if (parts.length === 1 && parts[0] === 'export' && m === 'GET') {
            // The per-package export's read gate, asked before anything is read.
            const denied = requireReadCapability(deps, _context); if (denied) return denied;
            // Closed query set: the door reads none, so a parameter is a
            // request it would otherwise answer as if it had been honoured.
            const unknownQuery = unknownQueryParamRefusalMessage(query, []);
            if (unknownQuery !== undefined) {
                return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
            }
            return { handled: true, response: await assemblePackageExportBundle(deps, registry, _context) };
        }

        // GET /packages/summary → [#42129] the list slimmed to what an entry
        // gate reads, under its validator (`ListPackageSummariesResponseSchema`).
        // Matched ahead of `GET /packages/:id`, as `export` above: `summary`
        // is never a package id. See {@link answerPackageSummaries}.
        if (parts.length === 1 && parts[0] === 'summary' && m === 'GET') {
            // The full list's read gate, asked before anything is read, so a
            // refused caller gets 403 whether or not it sent a validator.
            const denied = requireReadCapability(deps, _context); if (denied) return denied;
            // Closed query set: the door reads none.
            const unknownQuery = unknownQueryParamRefusalMessage(query, []);
            if (unknownQuery !== undefined) {
                return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
            }
            return answerPackageSummaries(deps, qlService, await listedPackages(deps, _context, registry), _context);
        }

        // GET /packages/:id/export → assemble a portable manifest from
        // sys_metadata overlay rows bound to this package (offline export).
        if (parts.length === 2 && parts[1] === 'export' && m === 'GET') {
            const denied = requireReadCapability(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            const manifest = await assemblePackageManifest(deps, id, registry, _context);
            if (!manifest) {
                return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            }
            return { handled: true, response: deps.success(manifest) };
        }

        // GET /packages/:id/customizations → [#28411, ADR-0146 D8 item 4] what
        // this deployment changed on an installed base: its `.custom` pair's
        // served overrides, the members the pair adds to the base's objects,
        // the arrangements the pair's extensions write (#36626), the base's
        // items switched off in the activation ledger, and the fields and
        // flows other packages contribute to it (#28722). See
        // {@link readPackageCustomizations}.
        if (parts.length === 2 && parts[1] === 'customizations' && m === 'GET') {
            // The read authority of `GET /packages/:id`, the same gate, asked
            // first. ⛔ No second authority check.
            const denied = requireReadCapability(deps, _context); if (denied) return denied;
            // Closed query set: the door reads none, so a parameter is a
            // request it would otherwise answer as if it had been honoured.
            const unknownQuery = unknownQueryParamRefusalMessage(query, []);
            if (unknownQuery !== undefined) {
                return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
            }
            const id = decodePathSegment(parts[0], 'package id');
            // A `.custom` id is refused naming its base, whether or not the
            // pair is installed: the question is about the id's shape, and the
            // base's read answers it.
            const baseOfPair = customizationBasePackageId(id);
            if (baseOfPair !== null) {
                return {
                    handled: true,
                    response: deps.error(
                        `Package '${id}' is the customization package of '${baseOfPair}'. Customizations are read for the base: `
                        + `GET /packages/${encodeURIComponent(baseOfPair)}/customizations.`,
                        400,
                        { code: 'VALIDATION_ERROR' },
                    ),
                };
            }
            // The id lookup of `GET /packages/:id`, with its 404 wording.
            if (!registry.getPackage(id)) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            const protocol = await resolveProtocol(deps, _context);
            if (!protocol || typeof protocol.listServedOverrides !== 'function') {
                return { handled: true, response: deps.error('Metadata service not available', 503) };
            }
            try {
                return {
                    handled: true,
                    response: deps.success(await readPackageCustomizations(id, protocol.listServedOverrides.bind(protocol), qlService)),
                };
            } catch (e: any) {
                return { handled: true, response: deps.errorFromThrown(e, 500) };
            }
        }

        // POST /packages/:id/move-in → move a SELECTION of loose items into
        // this package (ADR-0084 amendment of 2026-11-26, "Loose items stay
        // where they are, and one door moves them"). Body
        // `MoveIntoPackageRequestSchema`: `{ items: [{ type, name, member? }],
        // dryRun? }`. The door's gates are the package write doors'; what each
        // item is judged by is the save door's, inside the protocol.
        if (parts.length === 2 && parts[1] === 'move-in' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Moving loose metadata into package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Moving loose metadata into package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // A package the deployment ships is not a target, answered as every
            // package write door answers it. An id nothing installed passes
            // this predicate; the protocol refuses it with the save door's own
            // named-base judge (`422 WRITABLE_PACKAGE_REQUIRED`), never by
            // moving anything into it.
            const readOnly = requireWritablePackage(deps, qlService, id, 'move items into'); if (readOnly) return readOnly;
            const declared = MoveIntoPackageRequestSchema.safeParse(body);
            if (!declared.success) {
                const located = declared.error.issues
                    .map((issue) => `${issue.path.map(String).join('.') || '(body)'}: ${issue.message}`)
                    .join('; ');
                return {
                    handled: true,
                    response: deps.error(
                        `Invalid move-in body — ${located}. Nothing was moved: the body is { "items": [{ "type": string, `
                        + '"name": string, "member"?: string }, …], "dryRun"?: boolean }, naming at least one loose item.',
                        400,
                    ),
                };
            }
            // [ADR-0161 K4] What the door writes is the selection, so each
            // selected item's type is admitted as a `/meta` write of it is: a
            // `knowledge_source` asks `manage_knowledge_sources` and a
            // `datasource` asks `manage_platform_settings`
            // (`metaTypeWriteRefusal`, the one decision), before anything is
            // read or written. The engine's own call is answered without it.
            const moveCaller: any = _context?.executionContext;
            if (!moveCaller?.isSystem) {
                for (const item of declared.data.items) {
                    const typeRefusal = metaTypeWriteRefusal('POST', item.type, moveCaller);
                    if (!typeRefusal) continue;
                    return {
                        handled: true,
                        response: deps.error(
                            `Nothing was moved into package "${id}": moving ${item.type} '${item.name}' removes it from `
                            + `its package-less address and saves it into the package. ${typeRefusal.message}`,
                            typeRefusal.status,
                            { code: typeRefusal.code },
                        ),
                    };
                }
            }
            const protocol = await resolveProtocol(deps, _context);
            if (!protocol || typeof protocol.moveIntoPackage !== 'function') {
                return catalogNotImplemented(deps, _context, 'packages_move_in_unsupported');
            }
            // [ADR-0161 K4, guard two] A knowledge source is saved again under
            // the package with the caller as its author, so the author is
            // admitted as the `/meta` save admits one: may they search what it
            // indexes (`authoredKnowledgeSourceRefusal`, read off the stored body).
            for (const item of declared.data.items) {
                if (canonicalMetaUrlType(item.type) !== KNOWLEDGE_SOURCE_PACKAGE_TYPE || moveCaller?.isSystem || typeof protocol.getMetaItem !== 'function') continue;
                let stored: unknown;
                try {
                    stored = await protocol.getMetaItem({ type: item.type, name: item.name, ...(item.member ? { member: item.member } : {}) });
                } catch (e: any) {
                    // No such item: the protocol answers it `NOT_LOOSE`, and
                    // there is no body to admit. Any other failure refuses the
                    // move, as the duplicate door refuses an unreadable source.
                    if (e?.status === 404) continue;
                    return {
                        handled: true,
                        response: deps.error(
                            `Nothing was moved into package "${id}": knowledge_source '${item.name}' could not be read `
                            + `(${clientFacingFailureText(e, 'the read failed')}), and a knowledge source is admitted for `
                            + 'the caller before it moves. Try again.',
                            503,
                        ),
                    };
                }
                const body = (stored as { item?: unknown } | undefined)?.item ?? stored;
                const refused = await authoredKnowledgeSourceRefusal({
                    type: item.type,
                    item: body,
                    executionContext: moveCaller,
                    resolveKnowledgeService: () => resolveKnowledgeServiceForSave(deps, _context),
                });
                if (refused) {
                    return {
                        handled: true,
                        response: deps.error(
                            `Nothing was moved into package "${id}": knowledge_source '${item.name}' — ${refused.message}`,
                            refused.status,
                            { code: refused.code },
                        ),
                    };
                }
            }
            try {
                const actor = resolvePackageWriteActor(_context);
                const result = await protocol.moveIntoPackage({
                    targetPackageId: id,
                    items: declared.data.items,
                    ...(declared.data.dryRun ? { dryRun: true } : {}),
                    ...(actor !== undefined ? { actor } : {}),
                }) as MoveInAnswer & { refused?: ReadonlyArray<{ type: string; name: string; code: string; error: string }> };
                // A refused move left every item loose (what had moved was
                // moved back), and answers as the save door answers the same refusal: 422 with the first item's own code
                // in `error.code`. `error.details` is the whole move answer
                // (`MoveIntoPackageResponseSchema`, `outcome: 'refused'`), so a
                // caller reads every item's refusal, not only the first.
                if (result?.outcome === 'refused' && result.refused && result.refused.length > 0) {
                    const first = result.refused[0];
                    const others = result.refused.length - 1;
                    return {
                        handled: true,
                        response: deps.error(
                            `Nothing was moved into package "${id}": ${first.type} '${first.name}' — ${first.error}`
                            + (others > 0 ? ` (and ${others} more refusal${others === 1 ? '' : 's'} in error.details.refused)` : ''),
                            422,
                            { ...result, code: first.code },
                        ),
                    };
                }
                // Once for the whole move, now that its transaction has closed.
                await announceMovedPositions(deps, _context, id, result);
                return { handled: true, response: deps.success(result) };
            } catch (e: any) {
                return { handled: true, response: deps.errorFromThrown(e, 500) };
            }
        }

        // POST /packages/:id/duplicate → clone a writable BASE into a NEW
        // writable package, re-namespacing objects + rewriting references.
        // Body { targetPackageId, targetName?, targetNamespace? }.
        //
        // [#14451] The source must BE a base — {@link requireDuplicableSource},
        // which carries the measurement and the reasoning. ADR-0070 D4 is
        // declared-and-not-built ("D4–D6 remaining"), and its object is a *base*
        // ("clone a base into a new writable package"): what this route clones
        // is the source's `sys_metadata` rows, which a code package does not
        // have. ⛔ Do not read the sentence above as "any package can be
        // duplicated into an editable copy" — that is the aspiration the card
        // measured against, and the route does not implement it.
        if (parts.length === 2 && parts[1] === 'duplicate' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Duplicating package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Duplicating package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, `Duplicating package "${id}"`);
            if (oneReplica) return oneReplica;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            const protocol = await resolveProtocol(deps, _context);
            if (!protocol || typeof protocol.duplicatePackage !== 'function') {
                return catalogNotImplemented(deps, _context, 'packages_duplication_unsupported');
            }
            const targetPackageId = typeof body?.targetPackageId === 'string' ? body.targetPackageId.trim() : '';
            if (!targetPackageId) {
                return { handled: true, response: deps.error('Body { targetPackageId } is required', 400) };
            }
            // [#14451] Refuse BEFORE the protocol call: `duplicatePackage` mints
            // the target package record (`installPackage`) ahead of its copy
            // loop, so a refusal any later still leaves the empty shell behind.
            // [#40333, ADR-0146 D3 merge question 21] One per deployment: the
            // organization customization package is never a duplicate's source.
            const orgRefused = refuseOrganizationCustomizationAct(deps, qlService, id, 'duplicate');
            if (orgRefused) return orgRefused;
            const notABase = requireDuplicableSource(deps, qlService, id); if (notABase) return notABase;
            // [ADR-0161 K4, guard two] Each knowledge source the copy would
            // hold is admitted for this caller, before the copy's package
            // record is minted.
            const sourceAdmission = await refuseDuplicatedKnowledgeSources(deps, _context, protocol, id);
            if (sourceAdmission) return sourceAdmission;
            try {
                const actor = resolvePackageWriteActor(_context);
                const result = await protocol.duplicatePackage({
                    sourcePackageId: id,
                    targetPackageId,
                    ...(typeof body?.targetName === 'string' ? { targetName: body.targetName } : {}),
                    ...(typeof body?.targetNamespace === 'string' ? { targetNamespace: body.targetNamespace } : {}),
                    ...(actor !== undefined ? { actor } : {}),
                });
                // A unique rule the records under the copy already break is
                // stored and not kept by the database: named, as an install names it.
                return { handled: true, response: deps.success(await withUniqueRuleNotes(qlService, result)) };
            } catch (e: any) {
                // The copy is minted with the source's `engines`: the same
                // answer as the install door above, `details` included.
                if (isPlatformIncompatibleError(e)) {
                    const refusal = platformIncompatibleAnswer(e);
                    return {
                        handled: true,
                        response: deps.error(refusal.message, refusal.status, { code: refusal.code, ...refusal.details }),
                    };
                }
                return { handled: true, response: deps.errorFromThrown(e, 500) };
            }
        }

        // POST /packages/:id/ensure-customization → ensure the base's paired
        // customization package `<id>.custom` (ADR-0146 D3): answer it, creating
        // it when absent — `201` when this call created it, `200` when it was
        // already there. The body is the protocol's
        // (`ensureCustomizationPackage`, `@objectstack/metadata-protocol`),
        // which judges the packages; this door judges the caller, exactly as
        // the install door does — `manage_metadata` under `single`, the
        // platform operator alone under a wall (a tenant administrator is
        // refused `403`) — and the request shape, all before the protocol runs.
        if (parts.length === 2 && parts[1] === 'ensure-customization' && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Ensuring the customization package of "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4] Not asked `manage_knowledge_sources`, as the install
            // door is not: this door writes nothing of the base and creates an
            // empty pair, so no knowledge source is created, changed or removed
            // by it (pinned in `packages-ensure-customization.test.ts`).
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, `Ensuring the customization package of "${id}"`);
            if (oneReplica) return oneReplica;
            // AGENTS.md route rule 5: the measured closed query set is EMPTY —
            // the door reads the path and the session, no query parameter.
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // The door reads NO body: the base is the path's `:id`, and the
            // pair's id, namespace and dependency are derived from it, never
            // requested. A body carrying keys is refused rather than ignored,
            // so a caller who meant to name a namespace or a range learns that
            // nothing was read.
            if (body !== undefined && body !== null
                && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length > 0)) {
                return {
                    handled: true,
                    response: deps.error(
                        'The ensure-customization door reads no body: the base is the path\'s package id, and the '
                        + 'pair\'s id, namespace and dependency range are derived from it (ADR-0146 D3). Send no '
                        + 'body, or an empty object.',
                        400,
                    ),
                };
            }
            const protocol = await resolveProtocol(deps, _context);
            if (!protocol || typeof protocol.ensureCustomizationPackage !== 'function') {
                return catalogNotImplemented(deps, _context, 'packages_customization_ensure_unsupported');
            }
            try {
                const result = await protocol.ensureCustomizationPackage({ basePackageId: id });
                const res = deps.success(result);
                if (result.created) res.status = 201;
                return { handled: true, response: res };
            } catch (err) {
                // ADR-0141 D2's refusal of the pair's own install (a base at a
                // prerelease version, which the dependency check does not
                // admit) keeps its per-entry facts, as at the install door.
                if (isDependencyMissingError(err)) {
                    const answer = dependencyMissingAnswer(err);
                    return {
                        handled: true,
                        response: deps.error(answer.message, answer.status, { code: answer.code, ...answer.details }),
                    };
                }
                return { handled: true, response: deps.errorFromThrown(err, 500) };
            }
        }

        // [#40333] POST /packages/ensure-organization-customization → ensure
        // the deployment's one organization customization package (ADR-0146 D3
        // as amended 2026-12-09): answer it, creating it when absent — `201`
        // when this call created it, `200` when it was already there. A
        // dot-less literal at the `:id` position, which no package id can be
        // (an id is reverse-domain), so it shadows no package. The body is the
        // protocol's (`ensureOrganizationCustomizationPackage`,
        // `@objectstack/metadata-protocol`); this door judges the caller
        // exactly as the pair's ensure door does — `manage_metadata` under
        // `single`, the platform operator alone under a wall (one package per
        // deployment, never per organization: merge question 23) — and the
        // request shape, all before the protocol runs.
        if (parts.length === 1 && parts[0] === ENSURE_ORGANIZATION_CUSTOMIZATION_SEGMENT && m === 'POST') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const action = 'Ensuring the organization customization package';
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, action);
            if (walled) return walled;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, action);
            if (oneReplica) return oneReplica;
            // AGENTS.md route rule 5: the measured closed query set is EMPTY.
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            const bodyRefused = ensureOrganizationCustomizationBodyRefusal(deps, body); if (bodyRefused) return bodyRefused;
            const protocol = await resolveProtocol(deps, _context);
            if (!protocol || typeof protocol.ensureOrganizationCustomizationPackage !== 'function') {
                return catalogNotImplemented(deps, _context, 'packages_customization_ensure_unsupported');
            }
            try {
                const result = await protocol.ensureOrganizationCustomizationPackage({});
                const res = deps.success(result);
                if (result.created) res.status = 201;
                return { handled: true, response: res };
            } catch (err) {
                return { handled: true, response: deps.errorFromThrown(err, 500) };
            }
        }

        // GET /packages/:id[?version=] → get package, scoped to a version when
        // one is asked for (#17416 — see `readRequestedVersion`).
        if (parts.length === 1 && m === 'GET') {
            const denied = requireReadCapability(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            const loaded = registry.getPackage(id);
            // [#46620] A published package is here before the boot that loads it.
            const unloaded = loaded === undefined ? await unloadedPackage(deps, _context, id) : undefined;
            let pkg: any = loaded ?? unloaded;
            if (!pkg) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            // [#17416] The version scope is applied AFTER the id lookup, so an
            // id this registry does not hold keeps answering the wording
            // `packages-single-door.test.ts` pins — `Package '<id>' not found`,
            // whether or not `?version=` rode along. Only a package that IS
            // here can be at the wrong version.
            const requested = readRequestedVersion(query?.version);
            if (requested.kind === 'repeated') {
                // [#17672] A request-shape error, answered `400` in the shared
                // rule's own words — ⛔ never a `404`, which says "not found"
                // about a package that is right here. `deps.error` derives
                // `VALIDATION_ERROR` from the status; see `readRequestedVersion`.
                return {
                    handled: true,
                    response: deps.error(repeatedQueryParamMessage('version', requested.count), 400),
                };
            }
            if (requested.kind === 'exact') {
                const present = installedVersionOf(pkg);
                // [#46620] Each published version is a row of its own, so an
                // unloaded package is asked for the one named. A loaded one is
                // at the version it runs.
                const other = unloaded && present !== requested.value
                    ? await unloadedPackage(deps, _context, id, requested.value)
                    : undefined;
                if (other) {
                    pkg = other;
                } else if (present !== requested.value) {
                    return {
                        handled: true,
                        response: deps.error(
                            `Package '${id}' version '${requested.value}' not found`
                            + (present ? ` — ${unloaded ? 'published' : 'installed'} version is '${present}'` : ''),
                            404,
                        ),
                    };
                }
            }
            // [#14375] Same verdict, same predicate as the list door — and
            // [#14309] the same project-then-stamp order, for the same reason.
            // [#28318] `disableable` likewise, beside `writable`.
            const served = await servedPackage(deps, _context, pkg);
            return {
                handled: true,
                response: deps.success(unloaded
                    ? withUnloadedVerdicts(qlService, id, pkg, served)
                    : withServedVerdicts(qlService, served)),
            };
        }

        // PATCH /packages/:id → edit the manifest (name / description /
        // version / dependencies / syncable). A partial patch: only the fields present
        // are changed; lifecycle state (enabled / status / installedAt) is
        // preserved. `id` / `scope` / `type` are identity/structure and are
        // NOT editable here. Body accepts the fields flat or under a
        // `manifest` wrapper.
        if (parts.length === 1 && m === 'PATCH') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Updating package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Updating package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, `Updating package "${id}"`);
            if (oneReplica) return oneReplica;
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_WRITE_NO_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#24705] ADR-0070 D2: the manifest of a package the deployment
            // ships is the deployment's, so this door refuses it with the
            // answer install-overwrite, disable, publish, revert and delete
            // give. Asked BEFORE the body is read, so the answer is the same
            // whatever keys the body carries, and before `updatePackage`
            // re-persists the edited manifest to `sys_packages`. An id nothing
            // installed is writable by the predicate's own rule, so it still
            // reaches the 404 below.
            const readOnly = requireWritablePackage(deps, qlService, id, 'edit'); if (readOnly) return readOnly;
            // [#40333, ADR-0146 D3 merge question 21] The organization
            // customization package's manifest is the platform's: refused `409`
            // before the body is read, whatever keys it carries.
            const orgRefused = refuseOrganizationCustomizationAct(deps, qlService, id, 'edit-manifest');
            if (orgRefused) return orgRefused;
            // [#39576] A key the door does not read is refused, never dropped.
            const unreadKeys = packagePatchBodyKeyRefusal(body); if (unreadKeys) return { handled: true, response: deps.error(unreadKeys, 400, { code: 'VALIDATION_ERROR' }) };
            // [#39700] A read key whose value is not a string is refused, never dropped.
            const wrongType = packagePatchBodyTypeRefusal(body); if (wrongType) return { handled: true, response: deps.error(wrongType, 400, { code: 'VALIDATION_ERROR' }) };
            const wrapped = Boolean(body?.manifest && typeof body.manifest === 'object');
            const src = (wrapped ? body.manifest : body) ?? {};
            const patch: {
                name?: string;
                description?: string;
                version?: string;
                dependencies?: Record<string, string>;
                syncable?: boolean;
            } = {};
            if (typeof src.name === 'string') patch.name = src.name.trim();
            if (typeof src.description === 'string') patch.description = src.description;
            if (typeof src.version === 'string') patch.version = src.version.trim();
            // [ADR-0171 D6.6] Stored and served back; this server decides nothing by it.
            if (typeof src.syncable === 'boolean') patch.syncable = src.syncable;

            if (patch.name !== undefined && patch.name === '') {
                return { handled: true, response: deps.error('name must not be empty', 400) };
            }
            if (patch.version !== undefined && !SEMVER_2_0_0_VERSION_PATTERN.test(patch.version)) {
                return { handled: true, response: deps.error('version must be a SemVer 2.0.0 string (e.g. 1.0.0, 2.0.0-beta.1)', 400) };
            }
            // [#24670] `dependencies` — the declaration the save door's closure
            // verdict reads (ruling #9612), and the key its refusal tells the
            // author to edit («declare a dependency … in the `dependencies` of
            // P's manifest»). It could be set at create and never again, so for
            // a package that already existed that remedy had no door.
            //
            // ⭐ THE ROW IS JUDGED BY THE DECLARATION, by reference:
            // `ManifestSchema.shape.dependencies`, the row `POST /packages`
            // parses the same key with at create — never a shape restated
            // here. A malformed row is refused `400` (`VALIDATION_ERROR`, the
            // envelope the create door answers for it) BEFORE the protocol or
            // the registry is reached, so a refusal writes nothing, not even a
            // valid key sent beside it.
            //
            // The parsed row REPLACES the stored one whole — removing an entry
            // is the same write, with the entry left out, and `{}` clears the
            // declaration. ⛔ No in-use check is made here: an edit that takes
            // an object some stored item binds to out of the closure is
            // applied as given (the stored item is judged at its next save).
            if (src.dependencies !== undefined) {
                const declared = ManifestSchema.shape.dependencies.safeParse(src.dependencies);
                if (!declared.success) {
                    const key = wrapped ? 'manifest.dependencies' : 'dependencies';
                    const located = declared.error.issues
                        .map((issue) => `${[key, ...issue.path.map(String)].join('.')}: ${issue.message}`)
                        .join('; ');
                    return {
                        handled: true,
                        response: deps.error(
                            `Invalid package dependencies — ${located}. \`dependencies\` maps package ids to `
                            + `version requirements, e.g. { "com.acme.core": "^1.0.0" }`,
                            400,
                        ),
                    };
                }
                patch.dependencies = declared.data;
            }
            if (
                patch.name === undefined && patch.description === undefined
                && patch.version === undefined && patch.dependencies === undefined && patch.syncable === undefined
            ) {
                return { handled: true, response: deps.error('Body { name?, description?, version?, dependencies?, syncable? } — nothing to update', 400) };
            }

            const protocol = await resolveProtocol(deps, _context);
            if (protocol && typeof protocol.updatePackage === 'function') {
                try {
                    const updated = await protocol.updatePackage({ packageId: id, patch });
                    return { handled: true, response: deps.success(await servedPackage(deps, _context, (updated as any)?.package ?? updated)) };
                } catch (e: any) {
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }
            // Fallback: no protocol service — in-memory registry only.
            const pkg = registry.updatePackageManifest(id, patch);
            if (!pkg) return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            return { handled: true, response: deps.success(await servedPackage(deps, _context, pkg)) };
        }

        // DELETE /packages/:id → delete the package. Unregisters it from the
        // in-memory registry AND removes its persisted sys_metadata rows
        // (active + draft), tearing down each object's physical table by
        // default. `?keepData=true` preserves object tables (metadata-only
        // delete). Use case: "I don't want this package anymore."
        if (parts.length === 1 && m === 'DELETE') {
            const denied = requireManageMetadata(deps, _context); if (denied) return denied;
            const id = decodePathSegment(parts[0], 'package id');
            // [ADR-0131 D12 items 7–8] Under a wall, the platform operator's.
            const walled = await refuseWalledCatalogPackageWrite(deps, _context, `Deleting package "${id}"`);
            if (walled) return walled;
            // [ADR-0161 K4, guard one] A package that holds a knowledge source
            // where this verb reaches asks `manage_knowledge_sources` too.
            const sourceGate = await refuseKnowledgeSourcePackageWrite(deps, _context, {
                packageId: id, action: `Deleting package "${id}"`, reach: ['drafts', 'items'],
            });
            if (sourceGate) return sourceGate;
            // [cloud#3814 D1] Declared replicas on the Redis driver: this change
            // would reach the serving replica only. Refused before anything is written.
            const oneReplica = await refuseMultiReplicaPackageChange(deps, _context, `Deleting package "${id}"`);
            if (oneReplica) return oneReplica;
            // [#26857] `?keepdata=true` is not `keepData`: refused here, before
            // anything is deleted, rather than read as absent (drop the tables).
            const queryRefused = refusePackageWriteDoorQuery(deps, query, PACKAGE_DELETE_QUERY_PARAMS); if (queryRefused) return queryRefused;
            // [#23214] A repeated `?keepData=` is refused before the registry or
            // the protocol is touched: read as absent, it dropped the tables
            // the caller asked to keep (`refuseRepeatedWriteFlag`).
            const repeatedKeepData = refuseRepeatedWriteFlag(deps, query, 'keepData');
            if (repeatedKeepData) return repeatedKeepData;
            // [#46620] A package that is stored and not loaded is deleted by
            // this door too, so it meets the refusals below by its stored
            // manifest. Judged by the registry alone it was an unknown id: it
            // passed them, its row was deleted, and the answer was `404`.
            const unloaded = registry.getPackage(id) === undefined ? await unloadedPackage(deps, _context, id) : undefined;
            const judged = unloaded ? engineWithUnloadedPackage(qlService, id, unloaded) : qlService;
            // [#7560] ADR-0070: refuse BEFORE `uninstallPackage`, which is the
            // call that removed a platform package from the running registry
            // listing (and with it every object the package registers) until
            // the next restart.
            const readOnly = requireWritablePackage(deps, judged, id, 'delete'); if (readOnly) return readOnly;
            // [#40333, ADR-0146 D3 merge question 21] Never uninstalled: refused
            // `409` here, before anything is read or deleted. The protocol's
            // uninstall verb refuses it too (`runUninstallGuards`), for the
            // doors that reach it without this one.
            const orgRefused = refuseOrganizationCustomizationAct(deps, judged, id, 'uninstall');
            if (orgRefused) return orgRefused;
            // [#30999, ADR-0141 Open items 4] The uninstall withdraws the
            // package's `objectExtensions` fields from the served objects just
            // as a disable withholds them, so it asks the disable door's
            // verdict ({@link readDisableDependentRules}, never a second copy):
            // while an active validation rule of any enabled package reads one
            // of those fields, every write to the rule's object would be
            // refused once the package is gone, with no package left to
            // re-enable. Refused with the disable door's code and sentence
            // ({@link disableDependentRulesMessage}, in its uninstall form) under an uninstall lead,
            // BEFORE the protocol is resolved and `deletePackage`, the
            // registry withdrawal and the disable-record clear below, so a
            // refused uninstall leaves the stored rows, the running registry
            // and the environment's state exactly as they were. A package
            // already disabled withholds its fields already: the verdict is
            // empty and the uninstall proceeds as before.
            //
            // [#31232] Through {@link packageUninstallDependentRulesRefusal},
            // the ONE refusal the uninstall verb's guard answers too
            // (`ensureDependentRulesUninstallGuard`), so this door and every
            // in-process caller of `deletePackage` answer the same code and
            // the same words. Asked here as well, before the protocol is
            // resolved, because a host whose protocol has no `deletePackage`,
            // or that registered no guard, uninstalls through the registry
            // below; with a guard registered, this answer comes first and the
            // verb's guard is not reached on this path.
            const dependentRefusal = packageUninstallDependentRulesRefusal(registry, id);
            if (dependentRefusal) {
                return {
                    handled: true,
                    response: deps.error(dependentRefusal.message, dependentRefusal.status, { code: dependentRefusal.code }),
                };
            }
            const protocol = await resolveProtocol(deps, _context);
            const persists = Boolean(protocol && typeof protocol.deletePackage === 'function');

            // [#21276] Existence is READ here, never acted on. This line used to
            // be `registry.uninstallPackage(id)`, and the disable-record clear
            // below sat right after it — both BEFORE `deletePackage`. So when the
            // store then refused the `sys_packages` delete, the door answered the
            // failure while the running process had already dropped the package
            // (`GET` 404 until a restart brought it back) and the disable record
            // was already gone (a disabled package came back enabled). Measured
            // at this door on SQLite with a trigger refusing the delete.
            //
            // Triage's ruling for #21276 — refuse before withdrawing, not undo:
            // `deletePackage` deletes the stored row FIRST and refuses before it
            // removes anything else, so the door asks it first and touches the
            // running registry and the disable record only once it has answered.
            //
            // [#46620] An unloaded package exists too, where the verb that
            // deletes its stored row is there to be asked.
            const loaded = registry.getPackage(id) !== undefined;
            const existed = loaded || (persists && unloaded !== undefined);
            const visibilityBefore = servedDefaultVisibilities(registry);

            // Persisted removal (AI/runtime packages live in sys_metadata, not
            // just the in-memory registry — the registry uninstall alone would
            // leave the rows and tables behind).
            let persisted: DeletePackageResponse | undefined = undefined;
            // [#9960] `protocol` is an UNCONTRACTED service slot — `ServiceSlotContracts`
            // leaves it unmapped on purpose ("no written contract … rather than being
            // given a shape nothing checks") — so `resolveService` hands this door an
            // `any`. That `any` is what let the call below send keys no declared shape
            // named: `organizationId` (the key that decides an uninstall's blast radius)
            // and `keepData` are exactly the two the since-removed REST twin's option
            // type (#14503) could not express, and nothing compared the two doors'
            // requests. Narrowed
            // to the producer's declared verb, so what this door sends is checked
            // against the contract the implementation states.
            //
            // [#13598] That narrowing used to be written INLINE right here, as this
            // door's own one-off `{ deletePackage?(…) }` annotation, because it was the
            // only typed seam in a file of eleven untyped ones. It is now the
            // `deletePackage` member of {@link PackagesDomainProtocol} — the same
            // producer-declared request type, stated once for the whole file instead of
            // once at the one door that happened to need it first. The rule is
            // unchanged; only its address is.
            //
            // The `typeof … === 'function'` probe STAYS and the member stays optional:
            // the verb is absent from the spec's `PackageProtocol` (every member of
            // which is optional anyway), the slot takes whatever a host registers under
            // the name, and registrants carrying no `deletePackage` are real in-tree.
            // A capability question, asked as a capability probe — not a cast.
            //
            // [#20492] `protocol` is the one resolved above, before the registry
            // was touched.
            //
            // [#31023, ADR-0146 D1] The actor is the request's authenticated
            // user, resolved as every sibling package write door resolves it
            // (`resolvePackageWriteActor`), so each metadata delete the verb
            // performs is credited to that user in `sys_audit_log` and
            // `sys_metadata_history`. A caller with no user id sends no
            // `actor`, and the deletes stay unattributed, as before.
            if (protocol && typeof protocol.deletePackage === 'function') {
                try {
                    const keepData = query?.keepData === 'true' || query?.keepData === '1';
                    const actor = resolvePackageWriteActor(_context);
                    const userTextLocales = userTextLocalesOf(_context?.executionContext);
                    persisted = await protocol.deletePackage({
                        packageId: id,
                        ...(keepData ? { keepData: true } : {}),
                        ...(actor ? { actor } : {}),
                        ...(userTextLocales.length > 0 ? { userTextLocales } : {}),
                    });
                } catch (e: any) {
                    // [#21276] Nothing was touched on this path: the registry
                    // still holds the package and its disable record is intact.
                    return { handled: true, response: deps.errorFromThrown(e, 500) };
                }
            }

            // [#21276] Only now — the persisted delete has answered, or this host
            // has none — is the package withdrawn from the running registry.
            // `deletePackage` withdraws it itself on the same registry (its own
            // step after the stored rows), so this is usually a no-op and is
            // skipped when the package is already gone. A host with no
            // persisted half keeps exactly its old behaviour: the withdrawal is
            // the uninstall, and its refusal (another package extends an object
            // this one owns, ADR-0029) is the request's refusal.
            //
            // With a persisted half, that refusal does not arrive here:
            // `deletePackage` asks it (`SchemaRegistry.assertPackageUninstallable`)
            // before its store delete and throws it with nothing removed, which
            // the `catch` above answers — `500`, nothing changed. This `try`
            // stays as a safety net for a registry without that method, or a
            // throw nothing asked ahead of time. The stored rows are already
            // gone by then, so it is reported as `registryRemoved: false`
            // rather than as a failure the store does not bear out, and the
            // package leaves the running process at the next restart.
            if (registry.getPackage(id) !== undefined) {
                if (persists) {
                    try {
                        registry.uninstallPackage(id);
                    } catch (err) {
                        console.warn(
                            `[handlePackages] '${id}' was deleted from storage but the running registry refused to `
                            + `withdraw it, so this process keeps serving it until it restarts: ${(err as Error)?.message}`,
                        );
                    }
                } else {
                    registry.uninstallPackage(id);
                }
            }
            const registryRemoved = loaded && registry.getPackage(id) === undefined;

            // ⭐ [#18877 ruling item 3] A package that no longer exists has no
            // lifecycle state — so the DURABLE disable record goes with the row,
            // and the next install of this id is a FRESH install that lands at
            // the declared default. The registry half of the same sentence is
            // inside `uninstallPackage`, which forgets the id from the boot seed
            // set; this is the half that outlives the process.
            //
            // Without it the record was immortal: `DELETE` removed the row and
            // left the id listed on disk, the next boot seeded it back, and a
            // reinstalled package came up disabled with nothing anywhere saying
            // why — a disable the operator could no longer even see to undo,
            // since the package it named was gone. Written only for a package
            // this request found, so a 404 changes no state; and [#21276] only
            // once the persisted delete has answered — with a persisted half,
            // whenever its stored row is gone, even if the running registry
            // refused the withdrawal above.
            //
            // Same best-effort try/catch as the install arm above: the
            // uninstall itself already happened, so a state-store failure must
            // not turn it into a 500.
            //
            // [#31023] The verb clears the record itself when the runtime's
            // uninstall cleanup is registered on its protocol
            // (`ensurePackageStateUninstallCleanup`, from `AppPlugin.start`),
            // so every in-process caller of `deletePackage` gets the clear,
            // not only this door; its outcome rides on `persisted.cleanups`.
            // The verb runs its cleanups for every id it is asked to
            // uninstall, so with it a 404 here clears a record naming an id
            // that is neither installed nor stored. This door writes the
            // record only when the verb did not: a host with no persisted
            // half, or a protocol on a kernel that registered no such cleanup.
            const verbClearedState = persisted?.cleanups?.some((c) => c?.name === PACKAGE_STATE_UNINSTALL_CLEANUP) === true;
            if (!verbClearedState && (persists ? existed : registryRemoved)) {
                try {
                    await writePackageStateAfterChange(deps, _context, id, false);
                } catch (err) {
                    console.warn('[handlePackages] failed to clear persisted disable state on delete', { id, error: (err as Error)?.message });
                }
            }

            // [#33527] LAST of the withdrawal, after the registry's uninstall
            // and the verb's cleanups, as the install-local door announces its
            // uninstall: a subscriber that bound the package's flows and other
            // items re-reads a registry that no longer has them, before this
            // door answers. Whatever the answer below, partial included: the
            // package left the running registry either way. Not when the
            // registry kept it (refused, or never held it): a re-sync would
            // only read back what it serves.
            if (registryRemoved) await announcePackageReload(deps, _context, id, 'uninstalled');
            // [ADR-0168 R7] On a partial delete too: the registry no longer serves the package.
            await reconcileChangedDefaultVisibilities(deps, _context, registry, visibilityBefore, id);

            const deletedCount = persisted?.deletedCount ?? 0;
            const failedCount = persisted?.failedCount ?? 0;

            // [#7557] A failed persistence used to ride inside a 200: this
            // handler stated `success: true` unconditionally and forwarded the
            // protocol's own `{ success: false, deletedCount: 0 }` underneath
            // it, so the status line and the payload disagreed and every caller
            // that checks the status (which is every caller that does not go
            // digging into `persisted`) recorded an uninstall that had not
            // happened.
            //
            // The failure rule is the one the REST twin of this route stated
            // (`packages/rest/src/package-routes.ts`, until #14503 removed that
            // twin), kept in the same words on purpose — DELETE /packages/:id
            // had TWO doors (this dispatcher and the direct-mount REST
            // registrar), and two doors answering one request differently is
            // how this divergence arrived. Since #14503 this domain is the
            // single implementation of the route; the rule stays because it is
            // right, not because a twin still needs matching. Zero metadata
            // rows is still a successful uninstall — a runtime-registered
            // package that never published metadata has nothing in
            // `sys_metadata` — so only PER-ITEM failures make it a failure.
            //
            // Checked BEFORE the not-found test below, which asks
            // `deletedCount === 0`: an uninstall where every row failed to
            // delete also has `deletedCount === 0`, and answering "not found"
            // for a package whose rows are demonstrably present and demonstrably
            // stuck is the same lie one layer over.
            if (failedCount > 0) {
                return {
                    handled: true,
                    response: deps.error(
                        // [#48252] A failure carries no `advisories`: what the
                        // items that did go left is said in the message.
                        [`Deleting ${id} left ${failedCount} item(s) behind.`,
                            ...(persisted?.advisories ?? []).map((finding) => finding.userMessage || finding.message),
                        ].join(' '),
                        400,
                        {
                            code: 'PACKAGE_DELETE_PARTIAL',
                            registryRemoved,
                            failed: persisted?.failed,
                            cleanups: persisted?.cleanups,
                        },
                    ),
                };
            }
            // [#21276] `existed`, not `registryRemoved`: a package this request
            // found whose withdrawal the registry refused after its stored row
            // was deleted is not "not found".
            if (!existed && deletedCount === 0) {
                return { handled: true, response: deps.error(`Package '${id}' not found`, 404) };
            }
            // [#16781] `packageId` is REQUIRED by
            // `UninstallPackageApiResponseSchema` and this door did not send
            // it. Added, additively — `registryRemoved` and `persisted` stay
            // on the wire exactly as they were. They are keys the declared
            // schema does not carry, so a declared parse STRIPS them; that
            // residue is pinned by name in
            // `packages-read-delete-response-conformance.test.ts` rather than
            // fixed by deleting live keys from a published payload, which is
            // not this card's to do.
            //
            // [ADR-0153 D3] `advisories` is the declared key, so it leaves the
            // verb's own receipt for it.
            const { advisories, ...receipt } = persisted ?? {};
            // [#46620] `message` (declared) says what was removed where the
            // receipt cannot: no registry entry, and often no metadata row.
            const version = unloaded && installedVersionOf(unloaded);
            const message = unloaded
                ? `Package '${id}'${version ? ` version '${version}'` : ''} was stored and not loaded; it was removed from the package store.`
                : undefined;
            return {
                handled: true,
                response: deps.success({
                    packageId: id, success: true, ...(message ? { message } : {}), ...(advisories?.length ? { advisories } : {}), registryRemoved, persisted: persisted && receipt,
                }),
            };
        }
    } catch (e: any) {
        return { handled: true, response: deps.errorFromThrown(e, 500) };
    }

    return { handled: false };
}

/**
 * Assemble a portable, offline-installable package manifest from the
 * `sys_metadata` overlay rows bound to `packageId`.
 *
 * The resulting shape mirrors what `marketplace-install-local` →
 * `manifestService.register()` → `engine.registerApp()` consumes:
 *   `{ id, name, version, objects:[…], views:[…], flows:[…], … }`
 * where each category key is the PLURAL manifest name and its value is
 * an array of clean metadata bodies (provenance decorations stripped).
 *
 * [#43792] Every metadata type a package may hold is exported or named in
 * the answer's `leftOut` with a reason; the decision per type is
 * `packageExportRouteOf` (`../package-export-content.ts`), which also holds the
 * seeds (`data`) and translations (`translations`). [#43950] Every manifest key
 * that is no collection of items is carried or named the same way
 * (`packageExportKeyRouteOf`, the same module).
 *
 * @returns the manifest object, or `null` if the package id is unknown
 *          AND has no overlay-authored metadata.
 */
/**
 * [#28411, ADR-0146 D8 item 4, D3] The answer of `GET /packages/:id/customizations`
 * for the installed base `baseId`: five lists, each read from the one owner
 * of its fact, and their lengths. Served rows and ledger rows only; ⛔ no diff
 * against the base and no `basedOn` verdict (ADR-0146 D2, D6).
 *
 *  - **overrides** — the protocol's {@link ObjectStackProtocolImplementation.listServedOverrides}:
 *    the pair's ACTIVE rows the served-override predicate admits, the one the
 *    effective read serves by (N-10). ⛔ Never re-derived here.
 *  - **extensions** — the object registry's `extend` contributors bound to the
 *    pair, on every object the base OWNS (`getObjectOwner`). Each contributor's
 *    `definition` is the extension body as declared (`registerObject` stores it
 *    and folds nothing into an `extend` body), so its `fields`, `validations`
 *    and `indexes` ARE the members it adds: no diff against the base's
 *    definition is needed, and none is made.
 *  - **arrangements** — [#36626, ADR-0146 D10] the same contributors' whole
 *    arrangements: each key of `CUSTOM_ARRANGEMENT_KEYS` the body writes
 *    ({@link extensionArrangementKeys}, the reading the registry fold and the
 *    doors' judge share), one entry per object and key, named and never
 *    copied. A stored `object_extension` row is registered as this same
 *    contributor, its whole parsed body (`registerStoredObjectExtension`), so
 *    a tab list the record page saves into the pair is read here.
 *  - **switchedOff** — the activation ledger's rows recording the base as their
 *    package with `active: false`, through the ledger's one reader
 *    ({@link listPackageMetadataActivations}). A composition with no ledger
 *    object has switched nothing off, which is the ledger's own reading of
 *    absence (ADR-0126 §4: no row means active).
 *  - **contributions** — [#28722, ADR-0029 D7 / ADR-0146 D3] what OTHER packages
 *    bring to the base's surface, each item stamped with its package: see
 *    {@link readBaseContributions}.
 *
 * No per-organization axis (ADR-0131 D6): every source is environment-level,
 * so every caller the read gate admits gets the same answer. A base with no
 * pair package answers empty overrides, extensions and arrangements, and nothing here
 * creates the pair.
 */
async function readPackageCustomizations(
    baseId: string,
    listServedOverrides: NonNullable<PackagesDomainProtocol['listServedOverrides']>,
    ql: any,
): Promise<GetPackageCustomizationsResponse> {
    const overrides = await listServedOverrides({ packageId: baseId });

    const registry = ql?.registry;
    // [#29594, ADR-0146 D3 merge question 12] Every pair of the base: the
    // App's pair, then the per-package pair an earlier version created for it.
    const pairs = pairsOf(baseId, installedManifestsOf(registry));
    type Extension = GetPackageCustomizationsResponse['extensions'][number];
    const extensions: Extension[] = [];
    type Arrangement = GetPackageCustomizationsResponse['arrangements'][number];
    const arrangements: Arrangement[] = [];
    const arranged = new Set<string>();
    const pairIdsToRead = typeof registry?.getAllObjects === 'function' ? pairs : [];
    for (const pairId of pairIdsToRead) {
        for (const object of registry.getAllObjects(pairId) as Array<{ name?: unknown }>) {
            const name = object?.name;
            if (typeof name !== 'string' || registry.getObjectOwner(name)?.packageId !== baseId) continue;
            for (const contributor of registry.getObjectContributors(name) as Array<{ packageId?: unknown; ownership?: unknown; definition?: any }>) {
                if (contributor.packageId !== pairId || contributor.ownership !== 'extend') continue;
                const body = contributor.definition ?? {};
                for (const field of Object.keys(body.fields ?? {})) extensions.push({ object: name, kind: 'field', name: field });
                for (const rule of Array.isArray(body.validations) ? body.validations : []) {
                    if (typeof rule?.name === 'string') extensions.push({ object: name, kind: 'validation', name: rule.name });
                }
                for (const index of Array.isArray(body.indexes) ? body.indexes : []) {
                    extensions.push({
                        object: name,
                        kind: 'index',
                        ...(typeof index?.name === 'string' && index.name !== '' ? { name: index.name } : {}),
                        fields: Array.isArray(index?.fields) ? index.fields.filter((f: unknown): f is string => typeof f === 'string') : [],
                    });
                }
                // [#36626] Each arrangement the extension writes, by its key: one
                // entry per object and key, whichever of the base's pairs writes it.
                for (const key of extensionArrangementKeys(body)) {
                    const seen = `${name}\u0000${key}`;
                    if (arranged.has(seen)) continue;
                    arranged.add(seen);
                    arrangements.push({ object: name, key });
                }
            }
        }
    }
    const kindOrder = { field: 0, validation: 1, index: 2 } as const;
    extensions.sort((a, b) => a.object.localeCompare(b.object)
        || kindOrder[a.kind] - kindOrder[b.kind]
        || (a.name ?? '').localeCompare(b.name ?? ''));
    const keyOrder = (key: Arrangement['key']) => CUSTOM_ARRANGEMENT_KEYS.indexOf(key);
    arrangements.sort((a, b) => a.object.localeCompare(b.object) || keyOrder(a.key) - keyOrder(b.key));

    let ledgerRegistered = true;
    try {
        ledgerRegistered = typeof registry?.getObject !== 'function' || !!registry.getObject(METADATA_ACTIVATION_TABLE);
    } catch {
        // A registry that cannot answer is not an answer: read, and let the read decide.
    }
    const switchedOff = (ledgerRegistered && typeof ql?.find === 'function'
        ? await listPackageMetadataActivations(ql, baseId)
        : [])
        .filter((row) => row.active === false)
        .map((row) => ({ type: row.metadataType, name: row.name }))
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));

    const contributions = readBaseContributions(baseId, pairs, registry);

    return {
        packageId: baseId,
        overrides,
        extensions,
        arrangements,
        switchedOff,
        contributions,
        counts: {
            overrides: overrides.length,
            extensions: extensions.length,
            arrangements: arrangements.length,
            switchedOff: switchedOff.length,
            contributions: contributions.length,
        },
    };
}

/**
 * [#28722, ADR-0029 D7 as amended by ADR-0146 D3] The `contributions` of
 * `GET /packages/:id/customizations`: every field and flow a package other than
 * the base `baseId` and its pair `pairId` contributes to an object the base
 * OWNS (`getObjectOwner`), and every navigation item such a package contributes
 * to an app the base owns, each entry naming that package. Read from the three
 * registries that already record the contributor, never inferred:
 *
 *  - **field** — the object registry's `extend` contributors of the object, as
 *    the customizations' `extensions` reads the pair's: each contributor's
 *    `definition` is its extension body as declared, so its `fields` keys ARE
 *    the fields it adds, and its `packageId` is the package that declared it.
 *    One entry per contributor and field, so two packages adding a field of
 *    one name are two entries. A disabled package's contributor is skipped
 *    (`isPackageDisabled`), as the served object's fold withholds it.
 *  - **flow** — the metadata registry's flows (`listItems('flow')`, which
 *    already leaves a disabled package's out), whose `start` node's
 *    `config.objectName` is a base-owned object, attributed to the package
 *    stamp the registration put on it (its `_packageId`).
 *  - **nav** — [#27928, ruling 6566915346 letter E] the navigation-contribution
 *    registry (`getAppNavContributions`), the one the served app's fold
 *    (`applyNavContributions`) reads, for every app registered under the base
 *    (`listItems('app', baseId)`, which already leaves a disabled base's app
 *    out: nothing is served to contribute to). One entry per item of a
 *    contribution's `items` that declares an `id`, naming the contribution's
 *    `group` when it targets one; a contributed group's children ride inside
 *    it, as the fold folds them. A disabled package's contributions are
 *    skipped by the fold's own predicate (`isPackageDisabled`, #28117), so the
 *    list and the served navigation agree. No key is read from or written to
 *    any nav item.
 *
 * Every kind asks ONE question of its stamp, {@link codePackageOf}: is it a
 * code package's ({@link isCodeArtifactBody}: not the package-less
 * `sys_metadata` sentinel, not a tenant-authored body), and neither the base
 * nor its pair? Only where the stamp is read differs: the contributor's
 * `packageId` beside its `definition`, the flow's own `_packageId`, or the
 * nav contribution's `packageId`. An item authored in this environment is the
 * environment's, not a package's, and is not listed, whichever kind it is.
 *
 * Ordered as the member declares: the `field` and `flow` entries first, by
 * object, kind, name and package; then the `nav` entries, by app, group (an
 * entry with no group first), name and package.
 */
function readBaseContributions(
    baseId: string,
    pairIds: readonly string[],
    registry: any,
): GetPackageCustomizationsResponse['contributions'] {
    type Contribution = GetPackageCustomizationsResponse['contributions'][number];
    type ObjectContribution = Exclude<Contribution, { kind: 'nav' }>;
    type NavContribution = Extract<Contribution, { kind: 'nav' }>;
    const contributions: ObjectContribution[] = [];
    const navs: NavContribution[] = [];
    // The one stamp reading both kinds share: the package `packageId` names
    // when `body` is a code package's item and the package is neither the base
    // nor one of its pairs ([#29594] the App's pair, or the per-package pair
    // an earlier version created for it); `undefined` otherwise.
    const codePackageOf = (packageId: unknown, body: unknown): string | undefined => {
        if (typeof packageId !== 'string' || packageId === baseId || pairIds.includes(packageId)) return undefined;
        const stamped = { _packageId: packageId, _provenance: (body as { _provenance?: unknown } | null | undefined)?._provenance };
        return isCodeArtifactBody(stamped) ? packageId : undefined;
    };

    const owned = new Set<string>();
    for (const object of (typeof registry?.getAllObjects === 'function' ? registry.getAllObjects(baseId) : []) as Array<{ name?: unknown }>) {
        const name = object?.name;
        if (typeof name === 'string' && registry.getObjectOwner(name)?.packageId === baseId) owned.add(name);
    }

    for (const name of owned) {
        for (const contributor of registry.getObjectContributors(name) as Array<{ packageId?: unknown; ownership?: unknown; definition?: any }>) {
            if (contributor.ownership !== 'extend') continue;
            // A disabled package's extension is withheld from the served object
            // (`SchemaRegistry.resolveObject`), so its fields are not listed:
            // the fold's own predicate, asked as the `nav` loop below asks it.
            if (typeof registry.isPackageDisabled === 'function' && registry.isPackageDisabled(contributor.packageId)) continue;
            const packageId = codePackageOf(contributor.packageId, contributor.definition);
            if (packageId === undefined) continue;
            for (const field of Object.keys(contributor.definition?.fields ?? {})) {
                contributions.push({ kind: 'field', object: name, name: field, packageId });
            }
        }
    }

    if (owned.size > 0 && typeof registry.listItems === 'function') {
        for (const flow of registry.listItems('flow') as Array<{ name?: unknown; nodes?: unknown; _packageId?: unknown }>) {
            const packageId = codePackageOf(flow._packageId, flow);
            if (packageId === undefined || typeof flow.name !== 'string') continue;
            const start = Array.isArray(flow.nodes)
                ? flow.nodes.find((node: any) => node?.type === 'start')
                : undefined;
            const object = start?.config?.objectName;
            if (typeof object !== 'string' || !owned.has(object)) continue;
            contributions.push({ kind: 'flow', object, name: flow.name, packageId });
        }
    }

    if (typeof registry?.listItems === 'function' && typeof registry.getAppNavContributions === 'function') {
        const apps = new Set<string>();
        for (const app of registry.listItems('app', baseId) as Array<{ name?: unknown }>) {
            if (typeof app?.name === 'string') apps.add(app.name);
        }
        for (const app of apps) {
            for (const contribution of registry.getAppNavContributions(app) as Array<{ packageId?: unknown; group?: unknown; items?: unknown }>) {
                // [#28117] The fold's own predicate, asked per read as the fold asks it.
                if (typeof registry.isPackageDisabled === 'function' && registry.isPackageDisabled(contribution.packageId)) continue;
                const packageId = codePackageOf(contribution.packageId, undefined);
                if (packageId === undefined) continue;
                // The fold targets a group only when one is named (`if (c.group)`).
                const group = typeof contribution.group === 'string' && contribution.group !== '' ? contribution.group : undefined;
                for (const item of Array.isArray(contribution.items) ? contribution.items : []) {
                    const id = (item as { id?: unknown } | null | undefined)?.id;
                    if (typeof id !== 'string' || id === '') continue;
                    navs.push({ kind: 'nav', app, ...(group !== undefined ? { group } : {}), name: id, packageId });
                }
            }
        }
    }

    const kindOrder = { field: 0, flow: 1 } as const;
    contributions.sort((a, b) => a.object.localeCompare(b.object)
        || kindOrder[a.kind] - kindOrder[b.kind]
        || a.name.localeCompare(b.name)
        || a.packageId.localeCompare(b.packageId));
    navs.sort((a, b) => a.app.localeCompare(b.app)
        || Number(a.group !== undefined) - Number(b.group !== undefined)
        || (a.group ?? '').localeCompare(b.group ?? '')
        || a.name.localeCompare(b.name)
        || a.packageId.localeCompare(b.packageId));
    return [...contributions, ...navs];
}

/**
 * [#29563] Whether an item declares that it overrides `packageId`
 * (`overrides.package`, ADR-0146 D2). A package's own document never does: the
 * declaration names the base an item of the base's `.custom` pair replaces.
 */
function declaresOverrideOf(item: unknown, packageId: string): boolean {
    const overrides = (item as { overrides?: unknown } | null | undefined)?.overrides;
    return typeof overrides === 'object' && overrides !== null
        && (overrides as { package?: unknown }).package === packageId;
}

/**
 * [#29563, #29649, ADR-0146 D8 item 3] A package's own documents of one type,
 * out of its per-package layer `items`: an item that declares it overrides
 * `packageId` ({@link declaresOverrideOf}) is the package's `.custom` pair's
 * override, never one of the package's documents, so it is replaced, in its
 * place, by the package's own code artifact of the name when the layer lists
 * none beside it, and dropped otherwise. The artifact is the registry's
 * prefer-local answer for the package (`getArtifactItem`), kept only when it is
 * the package's own (`_packageId`) and declares no override itself.
 *
 * [#44410, ADR-0150 D4] An action's slot is its object too: a package may ship
 * one name on two objects, or on an object and on none, and those are two
 * actions. The prefer-local read sees no object, so the shipped action of an
 * override's object is read with `getPackageOwnActions`, never the name's one.
 */
function ownDocumentsOf(items: any[], type: string, packageId: string, registry: any): any[] {
    // [#43792] One document per name, or per member of it for a type whose
    // identity is a pair (an `email_template` is one per `(name, locale)`): an
    // override of one language never drops the package's own text in it because
    // the package holds the name in another.
    const slotOf = (it: unknown) => {
        const name = (it as { name?: unknown } | null)?.name;
        const member = type === 'action' ? standaloneActionOwnerKey(it) : itemDiscriminator(type, it);
        return member === undefined ? name : `${String(name)}\u0000${member}`;
    };
    const own = new Set(items.filter((it) => !declaresOverrideOf(it, packageId)).map(slotOf));
    const out: any[] = [];
    for (const it of items) {
        if (!declaresOverrideOf(it, packageId)) {
            out.push(it);
            continue;
        }
        const name = (it as { name?: unknown } | null)?.name;
        if (typeof name !== 'string' || own.has(slotOf(it))) continue;
        let artifact: unknown;
        try {
            const member = itemDiscriminator(type, it);
            artifact = type === 'action'
                ? (registry?.getPackageOwnActions?.(name, packageId) ?? [])
                    .find((action: unknown) => standaloneActionOwnerKey(action) === standaloneActionOwnerKey(it))
                : member === undefined
                ? registry?.getArtifactItem?.(type, name, packageId)
                : registry?.getArtifactItem?.(type, name, packageId, member);
        } catch {
            artifact = undefined;
        }
        if ((artifact as { _packageId?: unknown } | null | undefined)?._packageId !== packageId) continue;
        if (declaresOverrideOf(artifact, packageId)) continue;
        own.add(slotOf(it));
        out.push(artifact);
    }
    return out;
}

/**
 * [ADR-0146 D8 item 3] `object` with the actions its package ships on it: a
 * served object carries a declared customization of one of its actions in that
 * action's place, and that is the pair's document, never the package's, so the
 * package's own artifact of the object answers for it, as {@link ownDocumentsOf}
 * answers for a whole item. `object` itself when it carries none.
 */
function withShippedActions(object: any, packageId: string, registry: any): any {
    const actions: unknown = object?.actions;
    if (!Array.isArray(actions) || !actions.some((action) => declaresOverrideOf(action, packageId))) return object;
    const shipped: unknown = registry?.getArtifactItem?.('object', object.name, packageId)?.actions;
    const own = (Array.isArray(shipped) ? shipped : []).filter((action) => !declaresOverrideOf(action, packageId));
    return {
        ...object,
        actions: actions.flatMap((action) => (declaresOverrideOf(action, packageId)
            ? own.filter((each) => each?.name === action.name).slice(0, 1)
            : [action])),
    };
}

/**
 * [#29872, ADR-0146 D8 item 3 / D10] The `objectExtensions` entries of
 * `packageId` that its `object_extension` `items` do not already carry: each
 * `'extend'` contribution the registry holds for the package
 * (`SchemaRegistry.getObjectExtensionsOf`), whose target no item names. Those
 * are the extensions a manifest's `objectExtensions` registered
 * (`ObjectQL.registerApp`, which files no item): a package installed through
 * install-local, or a code package. Without them the package's export carried
 * none of its extensions, so a deployment restored from an export lost the
 * fields on its next export.
 *
 * A registry that cannot answer (a double predating the method) adds none,
 * as before. ⛔ Never the owner's: an extension is exported once, by the
 * package that contributes it; the owner's export carries its object without
 * it (the per-package layer's `onlyExtensionsOf`).
 */
function registeredExtensionsOf(items: readonly any[], packageId: string, registry: any): any[] {
    if (typeof registry?.getObjectExtensionsOf !== 'function') return [];
    const named = new Set(items.map((it) => (it as { extend?: unknown } | null)?.extend));
    const registered = registry.getObjectExtensionsOf(packageId);
    return (Array.isArray(registered) ? registered : []).filter((ext: { extend?: unknown }) => !named.has(ext?.extend));
}

/**
 * [#29760] Whether this runtime serves metadata type `type` (the canonical
 * singular): whether its live type vocabulary lists it under either spelling
 * (`getMetaTypes`, the one accessor that answers "which types exist here" for
 * the `/meta` listing too; each listed name folded through
 * `PLURAL_TO_SINGULAR`, as its other callers fold it). The question
 * {@link assemblePackageManifest} asks only after a per-type read threw, to
 * tell the one throw it may skip, a type this runtime does not serve, from a
 * failed read of a type it does.
 *
 * Fail closed: a protocol that brings no `getMetaTypes`, or whose vocabulary
 * cannot be read, has not shown the type unknown, so the type counts as served
 * and its failed read refuses the export. ⛔ The listing's own failure is not
 * reported: the refusal carries the read's failure, which is the one asked
 * about.
 */
async function runtimeServesMetadataType(protocol: PackagesDomainProtocol, type: string): Promise<boolean> {
    if (typeof protocol.getMetaTypes !== 'function') return true;
    let types: unknown;
    try {
        types = (await protocol.getMetaTypes())?.types;
    } catch {
        return true;
    }
    if (!Array.isArray(types)) return true;
    // The listing spells each type as its source stores it, singular or
    // plural; folded to the singular the export loop asks with.
    return types.some((listed) => typeof listed === 'string' && (PLURAL_TO_SINGULAR[listed] ?? listed) === type);
}

/**
 * [#29760] The refusal of a package export one of whose per-type reads failed,
 * for a type this runtime serves ({@link runtimeServesMetadataType}). The
 * export is the package's whole content or no answer (the exit right, and the
 * whole-or-absent rule of `PackageExportBundleSchema`, whose entries this
 * function's caller produces): an export without the type's collection reads
 * complete, and a reinstall from it lands without the type, telling nobody.
 *
 * The route's refusal family is kept, not a new code minted: the read's own
 * declared `status` / `statusCode` and string `code` ride on unchanged (a `503`
 * stays a `503`), so the door's `errorFromThrown(e, 500)` answers what it
 * answered for the read's throw everywhere else, and an undeclared throw is
 * its `500`. The sentence names the package and the type, and quotes the
 * read's own message only where ADR-0112's disclosure rule lets a caught
 * sentence be quoted ({@link clientFacingFailureText}); the read's error stays
 * on `cause` for the server-side record.
 */
function packageExportTypeReadRefusal(packageId: string, type: string, cause: unknown): Error {
    const quoted = clientFacingFailureText(cause, '');
    const err: Error & { status?: number; code?: string; cause?: unknown } = new Error(
        `Reading the '${type}' items of package '${packageId}' failed, so its export is refused `
        + `rather than answered without them${quoted ? `: ${quoted}` : '.'}`,
    );
    err.cause = cause;
    const thrown = cause as { status?: unknown; statusCode?: unknown; code?: unknown } | null | undefined;
    const status = typeof thrown?.status === 'number' ? thrown.status
        : typeof thrown?.statusCode === 'number' ? thrown.statusCode
        : undefined;
    if (status !== undefined) err.status = status;
    if (typeof thrown?.code === 'string' && thrown.code !== '') err.code = thrown.code;
    return err;
}

async function assemblePackageManifest(
deps: DomainHandlerDeps,
packageId: string,
registry: any,
context: HttpProtocolContext,
): Promise<Record<string, any> | null> {
    const protocol = await resolveProtocol(deps, context);
    if (!protocol || typeof protocol.getMetaItems !== 'function') return null;

    // [ADR-0131 D6] No organization: a package's manifest is its environment
    // rows (and its code), the same answer for every caller.

    // Provenance / overlay-bookkeeping keys that must never leak into a
    // portable manifest. Stripped at top level only — nested field bodies
    // are left untouched.
    const PROVENANCE_KEYS = new Set([
        '_packageId', '_packageVersionId', '_provenance', '_state',
        '_version', '_organizationId', '_source', '_id', '_rowId',
    ]);
    const clean = (item: any) => {
        if (!item || typeof item !== 'object') return item;
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(item)) {
            if (k.startsWith('_') || PROVENANCE_KEYS.has(k)) continue;
            out[k] = v;
        }
        return out;
    };

    // [#28574, ADR-0146 D2 / D10] A package's `object_extension` items travel
    // as its `objectExtensions`, the collection the install door registers as
    // `'extend'` contributors (`ObjectQL.registerApp`). `PLURAL_TO_SINGULAR`
    // carries no such pair — an extension merges into its target rather than
    // registering under a type of its own — so the pair is stated here, where
    // the item is read back out as the collection entry it is.
    const EXTENSIONS_KEY = 'objectExtensions';
    // [#39536] …and its twin: a package's `picklist_extension` items travel as
    // its `picklistExtensions`, the collection a pair install writes back as
    // items and `registerApp` hands to the registry.
    const PICKLIST_EXTENSIONS_KEY = 'picklistExtensions';
    const singularOf = (plural: string): string =>
        plural === EXTENSIONS_KEY ? 'object_extension'
            : plural === PICKLIST_EXTENSIONS_KEY ? 'picklist_extension'
                : PLURAL_TO_SINGULAR[plural];

    const manifest: Record<string, any> = {};
    let total = 0;
    const perPackageLayer = typeof protocol.getMetaItemsPerPackage === 'function';
    const pkg = (() => {
        try { return registry?.getPackage?.(packageId); } catch { return undefined; }
    })();
    // The package's own items of one type, or `undefined` for a type this
    // runtime does not serve: the one per-type read of the export.
    const readOwnItems = async (singular: string): Promise<any[] | undefined> => {
        let items: any[] = [];
        try {
            // getMetaItems applies the packageId filter at the
            // registry/overlay query level, so the returned items are
            // already scoped to this package — no client-side re-filter.
            // [#28409, ADR-0146 D8 item 3] A package exports its OWN items:
            // the per-package layer, where the protocol serves one, never the
            // effective read that serves a base's name with its pair's
            // declared override. So the base's export carries the base
            // unchanged, and its `.custom` pair's export carries the
            // overriding item with its `overrides` block.
            const res = typeof protocol.getMetaItemsPerPackage === 'function'
                ? await protocol.getMetaItemsPerPackage({ type: singular, packageId })
                : await protocol.getMetaItems!({ type: singular, packageId });
            items = Array.isArray(res?.items) ? res.items : [];
        } catch (e) {
            // [#29760] Only a type this runtime does not serve is skipped. A
            // failed read of a type it serves refuses the export, naming the
            // package and the type: an export without that collection reads
            // complete and is not (see {@link packageExportTypeReadRefusal}).
            if (!(await runtimeServesMetadataType(protocol, singular))) return undefined;
            throw packageExportTypeReadRefusal(packageId, singular, e);
        }
        // [#29563, ADR-0146 D8 item 3] …and, from that layer, never an item
        // that declares it overrides THIS package: that is the pair's
        // override, not one of the package's own documents. The layer can list
        // one under the base: a published `.custom` row is registered in the
        // registry's bare slot wearing the base's envelope (`_packageId` = the
        // base's), and for every type but `view` (#22057) that copy is listed
        // beside the base's own item. Measured for `dashboard` and `report`:
        // the base's export carried both, the second with the edited label and
        // the `overrides` block. A protocol with no per-package layer is read
        // as before.
        //
        // [#29649] …and the package's own document is served in its place: the
        // override copy is not always listed BESIDE the base's item. On a boot
        // that also holds the base's code documents in the metadata service
        // (`MetadataPlugin`'s artifact door, as every `defineStack` host does),
        // the layer merges the registry's items over the service's, one per
        // `(name, package)` slot, so the copy wearing the base's envelope takes
        // the base's slot and the base's own item is not listed at all.
        // Measured on a real showcase boot: a published dashboard or report
        // override left the base's export without the item, and after #29640
        // took those two out of the bare slot, a page, app, dataset, doc or
        // book override still did (#29613 holds them). The package's own
        // document is its code artifact, read prefer-local from the registry
        // (`getArtifactItem` with the package's id: the composite slot
        // `registerApp` filled, which the bare-slot copy never reaches), the
        // same body the layer serves for the name while no override is live.
        return perPackageLayer ? ownDocumentsOf(items, singular, packageId, registry) : items;
    };
    for (const plural of [...PACKAGE_EXPORT_PLAIN_KEYS, EXTENSIONS_KEY, PICKLIST_EXTENSIONS_KEY]) {
        let items = await readOwnItems(singularOf(plural));
        if (items === undefined) continue;
        // [#29872, ADR-0146 D8 item 3] …and a package's `objectExtensions` are
        // every extension it contributes, however it was installed. The layer
        // lists only the `object_extension` items (the stored rows the `/meta`
        // doors write); a manifest's `objectExtensions` (a package installed
        // through install-local, or a code package) are registered as the
        // package's `'extend'` contributors with no item, so they are read back
        // from the registry ({@link registeredExtensionsOf}). An item of the
        // same target is the one exported: it is the stored body the registry's
        // contribution was registered from.
        if (plural === EXTENSIONS_KEY) items = [...items, ...registeredExtensionsOf(items, packageId, registry)];
        // [#43792] …and so are its `picklistExtensions`, which an install
        // merges into the lists they extend without filing an item.
        if (plural === PICKLIST_EXTENSIONS_KEY) items = [...items, ...declaredPicklistExtensionsOf(items, pkg?.manifest)];
        if (items.length === 0) continue;
        // [#5320] `views` is partitioned rather than dumped: the registry's
        // ADR-0017 dual-read returns the container AND its expanded per-view
        // items, and the stack `views:` vocabulary (container-only) refuses the
        // expanded ones. Containers go to `views:`; expanded items the
        // container re-derives exactly are dropped (`folded` — the importing
        // loop's own expansion recreates them); the rest — standalone
        // ViewItems, overlays, edited expansions — go to `viewItems:`.
        if (plural === 'views') {
            // A container filed under another name than its object's comes from
            // the runtime door, which names its lists itself: judged as before.
            const ownsObject = (object: string): boolean => packageBodyDeclaresObject(pkg?.manifest, object)
                || registry?.getObjectOwner?.(object)?.packageId === packageId;
            const { views, viewItems } = partitionAssembledViewArtifacts(items.map(clean), (base, container) =>
                expandPackagedViewContainer(base, container, deriveViewContainerObject(container) !== base || ownsObject(base)));
            if (views.length > 0) manifest[plural] = views;
            if (viewItems.length > 0) manifest[ASSEMBLED_VIEW_ITEMS_KEY] = viewItems;
            total += views.length + viewItems.length;
            continue;
        }
        // [#28574] A package's `objects` are the objects it OWNS. The registry
        // lists an object under every package that contributes to it — the
        // one that extends it too — served as its owner's merged object
        // (`_packageId` the owner's). Exported, that would re-install as an
        // `'own'` claim on another package's object, refused at install
        // (`ObjectOwnershipConflictError`), and the extender's own fields
        // travel as its `objectExtensions` entry instead.
        if (plural === 'objects') {
            items = items.filter((it) => {
                const owner = (it as { _packageId?: unknown } | null)?._packageId;
                return owner === undefined || owner === null || owner === packageId;
            });
            if (items.length === 0) continue;
            items = items.map((it) => withShippedActions(it, packageId, registry));
        }
        manifest[plural] = items.map(clean);
        total += items.length;
    }

    // [#43792] The seeds and translations, in the shapes the install door
    // reads, and the list of what this export leaves out (`leftOut`, written
    // beside `withheldMaps` below).
    const { data, translations, leftOut } = await readContentBesideCollections({
        packageId, manifest: pkg?.manifest, caller: context?.executionContext, clean, readOwnItems,
    });
    if (data.length > 0) manifest.data = data;
    if (translations.length > 0) manifest.translations = translations;
    total += data.length + translations.length + leftOut.length;

    if (total === 0 && !pkg) return null;

    manifest.id = packageId;
    manifest.name = pkg?.manifest?.name ?? pkg?.name ?? packageId;
    manifest.version = pkg?.manifest?.version ?? pkg?.version ?? '1.0.0';
    if (pkg?.manifest?.label ?? pkg?.label) {
        manifest.label = pkg?.manifest?.label ?? pkg?.label;
    }
    // [#29617, ADR-0141 D5 / ADR-0146 D2] The two install-manifest keys an
    // install of this export decides by, read off the registry row's manifest
    // as it declares them (`PackageExportManifestSchema.namespace` /
    // `.dependencies`): without `namespace` the install door derives one from
    // the id (a `.custom` pair lands under `custom`), and without
    // `dependencies` a pair loses the edge to its base that orders its install
    // and admits its overrides. Absent on the row ⇒ absent here.
    const namespace = pkg?.manifest?.namespace;
    if (namespace !== undefined && namespace !== null) manifest.namespace = namespace;
    const dependencies = pkg?.manifest?.dependencies;
    if (dependencies !== undefined && dependencies !== null) manifest.dependencies = { ...dependencies };
    // [#43950] Every other manifest key an install reads (the menu entries the
    // package adds to other apps, its type, install modes, engine ranges,
    // languages, …), copied as the row declares it; the rest join `leftOut`.
    const declared = readDeclaredManifestKeys(packageId, pkg?.manifest, clean);
    Object.assign(manifest, declared.carried);
    leftOut.push(...declared.leftOut);
    // [#28640 ruling ③A] Every connector map the served read withheld whole,
    // named so an import can tell an incomplete map from one never written.
    // Omitted, not emptied, when nothing was withheld.
    const withheldMaps = await withheldConnectorMaps(protocol, packageId, manifest.connectors);
    if (withheldMaps.length > 0) manifest.withheldMaps = withheldMaps;
    // [#43792] Omitted, not emptied, when nothing was left out.
    if (leftOut.length > 0) manifest.leftOut = leftOut;
    // What this caller may read of it, item by item, as every package answer.
    return (await packageAnswerFor(deps, context))(manifest, 'export');
}

/** One entry of {@link PackageExportManifestSchema}'s `withheldMaps`. */
type WithheldMap = NonNullable<PackageExportManifest['withheldMaps']>[number];

/**
 * [#28640 ruling ③A] The `withheldMaps` of an export: each header or
 * environment-variable map of an exported connector that the served read
 * withheld whole, as `{ type: 'connector', name, path }`, in the order the
 * connectors are exported and, within one, the order the declaration lists
 * the positions.
 *
 * The export writes SERVED items, so a withheld map is simply absent from the
 * item, and an absence there cannot be told from a map never written. So the
 * verdict is read where the redaction is decided: each exported connector's
 * stored body, read on the protocol's by-name EXECUTION face
 * (`getMetaItemForExecution`), is handed to the same `connector` redactor the
 * served read ran, and every position it reports withheld that the
 * declaration names is listed. Only that decision leaves this function, never
 * a byte of the stored body: a position, and no header or variable name.
 *
 * A connector cannot be replaced by a declared override (`connector` is not an
 * overridable type, ADR-0146 D2), so the by-name read under the package's id
 * reads the item the per-package list served.
 *
 * ⛔ No verdict is guessed. A protocol without the execution face, or an
 * exported connector the face answers no body for, is a failure: an export
 * that writes this key promises that its absence means nothing was withheld.
 */
async function withheldConnectorMaps(
    protocol: Pick<PackagesDomainProtocol, 'getMetaItemForExecution'>,
    packageId: string,
    connectors: unknown,
): Promise<WithheldMap[]> {
    if (!Array.isArray(connectors) || connectors.length === 0) return [];
    const redact = getMetadataTypeRedactor('connector');
    if (!redact) {
        throw new Error(`[packages] export of '${packageId}': no 'connector' redactor is registered, so the export cannot name the connector maps the served read withheld.`);
    }
    if (typeof protocol.getMetaItemForExecution !== 'function') {
        throw new Error(`[packages] export of '${packageId}': the metadata protocol has no execution read (getMetaItemForExecution), so the export cannot name the connector maps the served read withheld.`);
    }
    const positions: readonly WithheldMap['path'][] = PackageExportManifestSchema.shape.withheldMaps.unwrap().element.shape.path.options;
    const withheld: WithheldMap[] = [];
    for (const connector of connectors) {
        const name = (connector as { name?: unknown } | null)?.name;
        if (typeof name !== 'string') continue;
        const stored = (await protocol.getMetaItemForExecution({ type: 'connector', name, packageId }))?.item;
        if (!stored || typeof stored !== 'object') {
            throw new Error(`[packages] export of '${packageId}': the execution read answered no body for connector '${name}', so the export cannot say whether its maps were withheld.`);
        }
        const { redactedKeys } = redact(stored as Record<string, unknown>);
        for (const path of positions) {
            if (redactedKeys.includes(path)) withheld.push({ type: 'connector', name, path });
        }
    }
    return withheld;
}

/**
 * [#28914] The answer of `GET /packages/export`: every package whose registry
 * row's `source` is not `code`, enabled or not, each once, dependencies first,
 * each entry exactly what `GET /packages/:id/export` answers for it
 * ({@link assemblePackageManifest}, the one producer: ⛔ no item is assembled,
 * cleaned or redacted a second way here). `PackageExportBundleSchema` is the
 * contract; its docblock argues each rule.
 *
 *  - **Which packages.** A `code` row is registered by the deployment's own
 *    code and travels with it, never with the bundle; the row's `source` is the
 *    one key that says so (⛔ not `manifest.scope`, not `writable`).
 *  - **Order.** ADR-0141 D5's, through the boot's own sorter
 *    ({@link orderHydrationBatch}) over each row's declared dependency ids
 *    ({@link declaredDependencyIds}): a `.custom` pair comes after its base,
 *    and a cycle keeps the registry's listing order among its members.
 *  - **Whole or absent.** A package whose export cannot be assembled fails the
 *    read, naming that package; ⛔ never a bundle that silently lacks one.
 */
async function assemblePackageExportBundle(
deps: DomainHandlerDeps,
registry: any,
context: HttpProtocolContext,
): Promise<NonNullable<HttpDispatcherResult['response']>> {
    const rows: any[] = Array.isArray(registry.getAllPackages?.()) ? registry.getAllPackages() : [];
    const seen = new Set<string>();
    const nodes: Array<{ item: string; label: string; packageIds: string[]; declaredIds: string[] }> = [];
    for (const row of rows) {
        if (row?.source === 'code') continue;
        const id = row?.manifest?.id ?? row?.id;
        if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue;
        seen.add(id);
        nodes.push({ item: id, label: id, packageIds: [id], declaredIds: declaredDependencyIds(row?.manifest) });
    }
    const packages: Record<string, any>[] = [];
    for (const id of orderHydrationBatch(nodes).ordered) {
        let manifest: Record<string, any> | null;
        try {
            manifest = await assemblePackageManifest(deps, id, registry, context);
        } catch (e: any) {
            const answer: any = deps.errorFromThrown(e, 500);
            const error = answer?.body?.error;
            if (error && typeof error.message === 'string') {
                error.message = `The export of package '${id}' could not be assembled, so no bundle is answered: ${error.message}`;
            }
            return answer;
        }
        if (!manifest) {
            return deps.error(
                `The export of package '${id}' could not be assembled (the metadata protocol answered nothing for it), so no bundle is answered.`,
                500,
            );
        }
        packages.push(manifest);
    }
    return deps.success({ packages });
}

/**
 * Apply just-published `seed` metadata: load each seed's rows into its
 * target object so publishing a seed draft makes the data live (the runtime
 * counterpart to staging it). Reads each seed body via the protocol, then
 * runs the {@link SeedLoaderService} — with no caller organization: a seed
 * dataset names the organization it populates (ADR-0131 D9, §12). Best-effort and
 * idempotent (upsert) — callers must never let this fail the publish.
 *
 * [#42142] `packageId` is the published package: a record that clashes with a
 * package the environment loads ahead of it is refused, naming both, and the
 * earlier package's value stays (ruling 7865226946), as at every other door.
 *
 * Lives at the runtime layer (not in the objectql publish primitive)
 * because the seed loader needs the data engine + metadata service, which
 * objectql cannot depend on without a layering cycle.
 */
async function applyPublishedSeeds(
deps: DomainHandlerDeps,
names: string[],
_context: HttpProtocolContext,
packageId: string,
): Promise<{ success: boolean; inserted?: number; updated?: number; errors?: unknown[]; error?: string; landed?: SeedAppliedLandedParsed[] }> {
    // [#4127] `protocol` keeps its `any` — no written contract, so this is where
    // the ledger honestly ends. `metadata` and `ql` are both evidenced now,
    // `objectql` as of batch 3: it is the same instance the `data` slot holds.
    const protocol = await resolveProtocol(deps, _context);
    const metadata = await deps.getService(_context, CoreServiceName.enum.metadata);
    const ql = await deps.resolveService(_context, 'objectql');
    if (!protocol || typeof protocol.getMetaItem !== 'function' || !ql || !metadata) {
        return { success: false, error: 'seed apply: required services unavailable' };
    }
    const datasets: any[] = [];
    const readErrors: string[] = [];
    for (const name of names) {
        // Read the just-published seed body. The protocol decides the scope,
        // not this call site: [ADR-0131 D6] every metadata read is
        // environment → code, so this read is env-wide by construction:
        // `sys_metadata` carries no organization column (ADR-0131 D6/D7), so
        // the environment's rows are the only partition there is — the one a
        // workspace seed is stored in and cold boot hydrates.
        //
        // [commit 8744de9e9] This used to be a two-attempt org-then-env ladder, written
        // when resolving the wrong scope here is what silently produced "0
        // rows loaded". The gate is that fix now, and it made the org-first
        // rung a byte-identical repeat: both attempts resolved the same
        // partition and served the same answer, so the only thing the second
        // one could still do was report an identical failed read twice on a
        // client-facing `seedApplied.errors[]`.
        //
        // ⛔ Do NOT restore an org-first attempt. An org-scoped `seed` row is
        // the unhydratable phantom `reportUnhydratableOrgScopedRows` exists to
        // warn about — reading it back would serve a body that vanishes at the
        // next restart. Dropping the organization is the REPAIR, exactly as on
        // the `app` flip above.
        let item: any;
        try {
            item = await protocol.getMetaItem({ type: 'seed', name });
        } catch (e) {
            // [#8443] The SAME rule as the catch at the door, applied to the
            // sibling key of the same field: `readErrors` becomes
            // `seedApplied.errors[]` on that 200 response, so it is a
            // client-facing payload too. Measured before the change: with
            // `sys_metadata` unreachable this read fails FIRST — before the
            // loader is ever constructed — and answered `"errors": ["read
            // project_seed: SQLITE_ERROR: no such table: sys_metadata"]`, so
            // fixing only the door's catch would have left the commonest
            // outage shape disclosing exactly as before. A DECLARED 4xx
            // refusal (`[item_locked]`, `[writable_package_required]`, …)
            // still reaches the author verbatim — that is the point of the
            // positive list.
            (deps.logger ?? console).warn(
                `[applyPublishedSeeds] seed body read failed for "${name}": ${(e as Error)?.message ?? String(e)}`,
            );
            readErrors.push(`read ${name}: ${clientFacingFailureText(e, 'the reason is in the server log')}`);
        }
        // protocol.getMetaItem returns a WRAPPER: `{ type, name, item, lock,
        // editable, … }` — the seed body (object/records) lives under
        // `.item`. ([#5563] The HTTP endpoint answers that same envelope now;
        // it used to unwrap on its default path, which is what the parenthetical
        // here used to say.) Tolerate the wrapper (`.item`) plus the
        // body-direct and `.metadata`/`.body` shapes other protocols may return.
        const seed = item?.object && Array.isArray(item?.records)
            ? item
            : (item?.item ?? item?.metadata ?? item?.body);
        if (seed?.object && Array.isArray(seed?.records)) {
            // [#15591] Strip the READ-TIME decorations before the closed parse
            // below. `getMetaItem` exits through `decorateMetadataItem`, which
            // stamps `_diagnostics` on every body whose type has a registered
            // schema — `seed` has one — so the document this door reads back is
            // the platform's own output and `SeedSchema` (closed since #4001)
            // refused it by name: `unrecognized_keys: ["_diagnostics"]`, minted
            // as a 422 by the `safeParse` below, delivered on a **200** as
            // `seedApplied.error`. Zero rows loaded, and the author told their
            // seed body failed spec validation when nothing about it is wrong.
            //
            // ⛔ NOT a blanket `startsWith('_')` strip, and deliberately not the
            // one `assemblePackageManifest` runs 300 lines up: the two paths
            // have opposite obligations, and the spec states both.
            // `METADATA_READ_DECORATIONS` is the list of the read path's own
            // annotations (`_diagnostics`, `_draft`, `_withheldFields`) and
            // its module says the ADR-0010 envelope (`_packageId`,
            // `_provenance`, …) is "deliberately NOT" a member — "the closed
            // metadata schemas allowlist them precisely so a served document
            // keeps its provenance on re-parse". `SeedSchema` is one of those:
            // it spreads `MetadataProtectionFields` on purpose. Measured on the
            // real producer, the served body carries BOTH keys and the schema
            // refuses exactly one — `_packageId` alone parses clean. So the
            // export path's blanket strip would drop provenance this schema
            // accepts, which is why the DECLARED list is the one to use here.
            //
            // ⛔ And NOT a widened schema: nothing about the request contract
            // changes. This removes an annotation the READ path added, which is
            // the only reason the round trip was not already closed.
            const body: any = stripReadDecorations(seed);
            // [#42142] A body served without a stamp is the published
            // package's: the refusal names it, and its own datasets on the
            // shared list are not judged against it.
            datasets.push(typeof body._packageId === 'string' ? body : { ...body, _packageId: packageId });
        } else {
            readErrors.push(`seed "${name}" body unreadable (keys: ${item ? Object.keys(item).join(',') : 'none'})`);
        }
    }
    // Seeds were published but none could be read back → surface it (do NOT
    // report success with 0 rows, which hides the failure).
    if (datasets.length === 0) {
        return { success: false, inserted: 0, updated: 0, error: 'seed apply: no readable seed bodies', errors: readErrors };
    }

    const { SeedLoaderService } = await import('../seed-loader.js');
    const { SeedLoaderRequestSchema } = await import('@objectstack/spec/data');
    // [#25779] The service a seed file is stored through; absent, a row naming
    // one is refused by the loader, by name.
    const fieldFiles = await Promise.resolve()
        .then(() => deps.resolveService(_context, FIELD_FILE_SERVICE))
        .catch(() => undefined) as IFieldFileService | undefined;
    const loader = new SeedLoaderService(ql, metadata, deps.logger ?? console, { getFieldFiles: () => fieldFiles });
    // [#8443] `safeParse`, not `parse` — the same producer-side declaration
    // #8333's P9 made next door, for the same reason. This catch's caller now
    // withholds anything undeclared, and a raw `ZodError` declares nothing, so
    // a malformed seed body would have been blanked to `seed apply failed`
    // (measured before the change, it arrived as a multi-line dump of zod
    // internals — authoring feedback, and the one population that must
    // survive). Declaring it 422 at its own producer is what keeps BOTH true:
    // the driver text is withheld and the author still learns which seed and
    // which key. The envelope is minted by `metadata-protocol`'s own helper, so
    // one authoring mistake cannot get two different envelopes depending on
    // which protocol served the publish.
    const parsedRequest = SeedLoaderRequestSchema.safeParse({
        seeds: datasets,
        config: {
            // [#30081] No mode of its own: each seed's `mode` is the spec
            // default (`ignore`, create-only) unless the seed declares one.
            multiPass: true,
        },
    });
    if (!parsedRequest.success) throw seedRequestValidationError(parsedRequest.error.issues);
    // [#42142] The packages this environment loads ahead of the published one,
    // read off the shared list like every other seed door. The package id is
    // handed too: its place on the list may be known only by the owner index
    // its install filed unstamped entries under. No list: nothing is ahead.
    const shared: unknown = await deps.resolveService(_context, 'seed-datasets');
    const ahead = SeedLoaderService.datasetsAhead(Array.isArray(shared) ? shared : undefined, datasets, packageId);
    const r = await loader.load(parsedRequest.data, { ahead });
    return {
        success: r.success,
        inserted: r.summary.totalInserted,
        updated: r.summary.totalUpdated,
        errors: [...readErrors, ...(r.errors ?? [])],
        // [#30348] The same per-object split (created vs matched, capped) the
        // in-protocol apply reports — one projection, imported, so the
        // receipt's two producers cannot disagree about which rows landed.
        landed: seedAppliedLanded(r.results),
    };
}
