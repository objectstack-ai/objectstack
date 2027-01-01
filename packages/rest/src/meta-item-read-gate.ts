// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20193] THE per-caller read gate of one `/meta/:type/:name` document — one
 * implementation, called by both transports that serve that read.
 *
 * ## Why this module exists
 *
 * Two transports answer `GET /meta/:type/:name` (and its `/published` twin):
 * `RestServer`, and the runtime dispatcher's `/meta` domain, which is the ONLY
 * answer on a host that mounts just the `${prefix}/*` catch-all —
 * `@objectstack/hono`'s `createHonoApp`, the documented embed shape, and any
 * adapter written on the public `HttpDispatcher` API. Neither can mount the
 * other: `RestServer` needs an `IHttpServer`, and that catch-all is terminal
 * by design (ADR-0076 OQ#9), so the dispatcher's `/meta` branches stay the
 * fallback fabric ADR-0076 item 9 records. The per-caller gate lived inside
 * `RestServer` (#20156), so the dispatcher applied none of it: a member
 * `RestServer` refuses a `{ permissionSet }`-gated doc read its body there, and
 * an app's `requiredPermissions` entries reached every member.
 *
 * Porting the gates into `packages/runtime` would be a second audience
 * resolver, which ruling `5793362670` item 1 forbids (「⛔ no second
 * resolver」). So the gate moved here, unchanged, out of `RestServer`: every
 * decision below is the one `RestServer` made, and each transport hands in
 * only its own I/O — how it knows the caller, how it reads a metadata list,
 * where the security service is, how it probes a deployment's services
 * ({@link MetaItemReadGateSources}). The verdict is DATA
 * ({@link MetaItemReadVerdict}); each transport writes a refusal on its own
 * wire, the way it writes every other refusal.
 *
 * ⛔ Do not add a decision to a transport's adapter. A gate added HERE reaches
 * both transports; a gate added in one of them is the defect this module
 * closed, reopened one layer over.
 *
 * `RestServer` keeps its private helper names (`filterAppForUser`,
 * `resolveDocsAudience`, `resolveNavServability`, …) as one-line delegates to
 * the functions below, so its other docs and app reads — the book tree, the
 * alternate doors — ask this same implementation.
 *
 * [#20237] The LIST read had the same two transports and the same split:
 * `RestServer`'s `GET /meta/:type` pruned inline, and the dispatcher's list
 * branch pruned nothing. Its gate lives here too
 * ({@link createMetaListReadGate}), built from the same functions over the
 * same ports.
 *
 * [#20320 · #20408] …and so does every other step those reads take after the
 * store read: the list chain ({@link createMetaListAnswer}), the item read's
 * ({@link createMetaItemAnswer}), the book tree ({@link createMetaBookTreeAnswer}),
 * the list's unknown-type refusal ({@link refuseUnknownMetaListType}), the
 * object mask's cache posture ({@link projectMetaObjectSchema}) and the
 * caller's vetted organization ({@link metaCallerOrganizationId}).
 * [#20478] So does the layered view, on both of its spellings
 * ({@link createMetaLayeredAnswer}, {@link wantsMetaItemLayers},
 * {@link metaItemLayersDeprecationHeaders}).
 * `meta-list-projection-parity.test.ts` and `meta-read-org-scope-parity.test.ts`
 * in `@objectstack/runtime` drive both transports over the same fixtures and
 * hold the answers equal.
 *
 * [#22639] The AUDIENCE gate — `requiredPermissions`, a list of capabilities
 * the caller must ALL hold — is asked through ONE predicate,
 * {@link holdsRequiredPermissions}, by every arm that reads the key: an app and
 * its navigation entries, a list view (a view item, a view container's `list`
 * and `listViews` entries, an object's own `listViews`) and a dashboard. ⛔ No
 * second evaluator, and no any-of form: "or" is one capability granted to
 * several permission sets.
 */

import type {
    AudienceCaller, Book, DocAudienceReader, ItemTranslationI18n, ResolvedBook, ResolveOptions, ResolverDoc, UnreachedBookDoc,
} from '@objectstack/spec/system';
import {
    PLATFORM_LOCALE_TAGS, deploymentTranslateOptions, itemOwnerPackageId, itemTranslateOptions, platformLocaleTagOf,
    preferredLocaleFromHeader, readsOwnLanguageOnly, renderOperationMessage, resolveBundleLocale, resolveLocaleAmong,
} from '@objectstack/spec/system';
import { apiExposureDenialReason } from '@objectstack/spec/data';
import { resolveObjectSortability } from '@objectstack/spec/api';
import { canonicalMetaUrlType, unrecognisedMetaTypeRefusal } from '@objectstack/spec/shared';
import {
    ObjectSchemaMaskEvaluationError,
    actionObjectOverrideTargets,
    actionServedWithoutOwnObject,
    applyObjectExtensionMask,
    applyObjectSchemaMask,
    objectSchemaFieldPosture,
    relateObjectExtensionMaskPosture,
    isObjectSchemaMaskExempt,
    relateObjectSchemaMaskPosture,
    resolveObjectSchemaRuntimeView,
    type ObjectSchemaMaskPosture,
    // [#27884] The type-level read row, shared with the engine's stored-row
    // read gate — see `META_TYPE_READ_CAPABILITIES` below.
    STORED_METADATA_TYPE_READ_CAPABILITIES,
    // Who may read a package: the cohort `GET /packages` admits.
    OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES,
    // Handler source is served to authors: the one home of the document
    // functions, shared with the engine's stored-row read gate.
    HANDLER_SOURCE_READ_CAPABILITIES,
    withoutHandlerSources,
} from '@objectstack/metadata-core';
import { ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS } from '@objectstack/core';
// [#22614] The registry's one spelling of a container's binding, through its
// import-free leaf entry (that module's header measures why the leaf exists).
import { deriveViewContainerObject } from '@objectstack/metadata/view-container';
import type { ExpandedViewItem } from '@objectstack/spec/ui';
import { isEndpointMatchAuthority, selectServedEndpoints } from './served-endpoints.js';
import { logError, logWarn } from './log.js';
import { packageAnswerOf } from './package-answer.js';
import type { PackageAnswerForm } from './package-answer.js';
import { listUnopenedBookDocs, meantForBook, warnUnopenedBookDocs, warnUnreachedBookDocs } from './book-unreached-docs.js';
import type { UnopenedBookDoc } from './book-unreached-docs.js';
import { metaRepresentationCaching } from './meta-representation-validator.js';
import { withClearedReferences, type ClearedReferencesSources } from './meta-cleared-references.js';
import { resolveNavDatasetAdmission, type NavDatasetAdmissionGate, type NavDatasetReads } from './meta-app-nav-dataset-admission.js';
// [#23072] The recognition sentence and the arity rule's portable halves, for
// the by-name doors' query decision ({@link metaItemQueryRefusal}).
import { unknownQueryParamRefusalMessage } from './query-allowlist.js';
import { metaItemStateValueRefusalMessage, metaPreviewValueRefusalMessage } from './meta-item-state-value.js';
import { readSingleQueryValue, repeatedQueryParamMessage } from './query-multiplicity.js';
import {
    metaListFilterNotServedRefusal,
    metaListItemBindsObject,
    metaListObjectBindingType,
    metaListServesObjectFilter,
} from './meta-list-object-filter.js';

// ── The ports each transport supplies ─────────────────────────────────────────

/**
 * The slice of a request's execution context the gate reads: who the caller is
 * (`userId`), what they may do (`systemPermissions`), and — internal to
 * `RestServer`'s resolution — the per-request kernel a service probe prefers.
 */
export interface MetaReadGateCaller {
    userId?: unknown;
    systemPermissions?: unknown;
    /**
     * [#20156] May this caller WRITE the item being read? The transport's own
     * answer, asked exactly as its save door asks it (REST: the admission of
     * `PUT /meta/:type/:name`, `metaWriteCapabilityVerdict` for `save`) — a
     * CALLER property, in ADR-0106 D4's shape, never a route property.
     *
     * Read only where the door's policy honours the author exemption
     * ({@link MetaReadGatePolicy.app} `author-exempt`); a transport supplies it
     * only there. Absent reads as `false`: no exemption.
     */
    mayWriteItem?: boolean;
    [key: string]: unknown;
}

/** The security-service verbs these chains read: the docs audience's, and the position list's. */
export interface MetaReadGatePermissionSetResolver {
    resolvePermissionSetNames?(context: any): Promise<unknown> | unknown;
    /**
     * [#25333] `ISecurityService.describePositionGrants` — read by the
     * `position` list's `?include=grants` step ({@link describeMetaPositionList}).
     */
    describePositionGrants?(positions: readonly string[], context: any): Promise<unknown> | unknown;
    /**
     * [objectstack#41280] `ISecurityService.describePermissionSetUsage` — read by
     * the `permission` list's `?include=usage` step ({@link describeMetaPermissionList}).
     */
    describePermissionSetUsage?(permissionSets: readonly string[], context: any): Promise<unknown> | unknown;
}

/** How a transport reads the caller (the audience half of the ports). */
export interface MetaReadGateAudienceSources {
    /**
     * This request's caller as the transport resolved it, or `undefined` for an
     * anonymous one. A REJECTION is an authorization-store outage and must
     * propagate — ⛔ never answer `undefined` for a caller that could not be
     * resolved, which would read the outage as "anonymous".
     */
    resolveCaller(): Promise<MetaReadGateCaller | undefined>;
    /**
     * The security service holdings are resolved through, or `undefined` when
     * the deployment has none. A throw is read as "holdings unresolvable", so
     * gated audiences DENY (ADR-0049).
     */
    resolveSecurityService(): Promise<MetaReadGatePermissionSetResolver | undefined>;
    /**
     * [ADR-0046 §6.7] The capabilities a `{ systemPermission }` book audience
     * reads, when the transport's holdings caller is NOT the request's own
     * caller (the MCP docs door's delegated agent envelope, whose audience
     * reads the delegating person's grants). Absent: the caller's own
     * `systemPermissions` ({@link resolveCaller}), the list every
     * `requiredPermissions` arm of this gate reads. A rejection, or an answer
     * that is not a list, is read as "holdings unresolvable", so those
     * audiences DENY (ADR-0049).
     */
    resolveAudienceSystemPermissions?(): Promise<unknown>;
    /**
     * [#30126 row 12] The deployment's `errors.*` override lookup (an
     * `II18nService.t`-compatible function), or `undefined` when there is none —
     * the hook `renderOperationMessage` reads first, as plugin-security's
     * refusals hand it. Absent: the built-in catalog alone, still in the
     * caller's locale. A rejection is read as "no override", never as a fault:
     * a refusal's wording must not turn a 403 into a 500.
     */
    resolveMessageTranslator?(): Promise<MetaReadGateMessageTranslator | undefined>;
    /**
     * [#45077] The language this request asked for ({@link metaRequestLocale}
     * over the transport's own request). A refusal is worded in it first: an
     * anonymous reader of a gated book or doc has no context, or one that
     * carries no locale, to read the language from. Absent, or `undefined`:
     * the caller's `locale`, then `en`.
     */
    requestLocale?(i18n?: unknown): string | undefined;
}

/** An `II18nService.t`-compatible lookup, as {@link MetaReadGateAudienceSources.resolveMessageTranslator} answers it. */
export type MetaReadGateMessageTranslator = (key: string, locale: string, params?: Record<string, unknown>) => string;

/** How a transport reads a whole metadata type (the list half of the ports). */
export interface MetaReadGateListSource {
    /**
     * One `getMetaItems` LIST read of `type`, env-wide — or `undefined` when
     * this transport's protocol has no list read at all. A THROW is a fault,
     * ⛔ never an empty list: an empty book list is "no gated book anywhere" and
     * an empty doc corpus is "every doc unclaimed, so `org`" — both GRANT.
     * [#25783] For `object` a transport hands in the protocol's execution face
     * (`getMetaItemsForExecution`) where it has one: every reader of that list
     * ({@link loadObjectItems}) reads an `enable` and serves nothing, so the
     * served face's per-object diagnostic is pure cost there.
     */
    listMetaItems(type: 'book' | 'doc' | 'object'): Promise<unknown> | undefined;
    /**
     * [#24031] One `getMetaItem` BY-NAME read of the object `name`, env-scoped
     * the way {@link listMetaItems} is — absent when this transport's protocol
     * has no by-name read, and then {@link loadObjectItem} asks the list as
     * before. Answers the read's envelope (`{ item }`). A THROW is a fault,
     * ⛔ never "no such object". [#24535] REST hands in the protocol's
     * execution face (`getMetaItemForExecution`) where it has one: the same
     * envelope and the same refusals, with an undecorated `item`.
     */
    getObjectItem?(name: string): Promise<unknown>;
}

/** Everything {@link createMetaItemReadGate} reads, supplied by the transport. */
export interface MetaItemReadGateSources extends MetaReadGateAudienceSources, MetaReadGateListSource {
    /**
     * The ADR-0057 D10 service probe for this caller's deployment, or `null`
     * when nothing can be probed — the service gates then fail OPEN, as they
     * always have.
     */
    serviceProbe(caller: MetaReadGateCaller | undefined): ((name: string) => Promise<boolean>) | null;
    /** Where the nav-servability prune log records what it has already said (one line per key). */
    readonly navPruneLogged: Set<string>;
    /**
     * [#42700] What the app navigation's dataset arm reads: the protocol, and
     * the analytics service whose verdict it asks
     * (`./meta-app-nav-dataset-admission.ts`). Absent, the arm judges nothing
     * and every entry is served.
     */
    readonly navDatasetReads?: NavDatasetReads;
    /**
     * [#7557, #24210] Does the by-name read withhold this item because its
     * owning package is disabled? Withheld means the plain read, under the
     * same `?package=` scope, serves no `item` while its kept protection
     * envelope names an owner (`packageId`, the served item's `_packageId`)
     * the engine registry's `isPackageDisabled` answers `true` for: the field
     * and predicate the protocol's list and by-name reads ask, and the
     * protocol's own decision of which types it hides (`package` never is).
     * The layered answer cannot say it itself: a runtime-saved item's layers
     * carry no owner.
     *
     * Read by the layered chain ({@link createMetaLayeredAnswer}) only.
     * Absent, or a registry that cannot answer, is "not withheld": the answer
     * before #24210. A REJECTION is a fault and propagates, ⛔ never "not
     * withheld".
     *
     * [#32076] Asked at the member the layers were read at: the plain read
     * it stands on reads that member, and a read naming a package is judged
     * at member grain (ADR-0150 D5), so a dependent's added locale read with
     * no member would be judged as the base's canonical one and refused.
     */
    isItemOfDisabledPackage?(item: { type: string; name: string; packageId?: string; member?: string }): Promise<boolean>;
    /**
     * [#28337, ADR-0048] The refusal of a layered read that names NO package,
     * of a name whose active rows two or more packages hold: the protocol's
     * `packagelessLayeredReadRefusal`, which answers the refusal the
     * package-less save and delete answer for the same rows (`409
     * RESOURCE_CONFLICT`, the holders and the `?package=` prescription), or
     * `undefined` when one package or none holds the name.
     *
     * Read by the layered chain ({@link createMetaLayeredAnswer}) only, and
     * only for a request with no `?package=`. Absent (a protocol without the
     * judge) refuses nothing: the answer before #28337. A REJECTION is a fault
     * and propagates.
     */
    packagelessLayeredReadRefusal?(item: { type: string; name: string; member?: string }): Promise<Error | undefined>;
}

// ── The caller's organization ─────────────────────────────────────────────────

/**
 * [#20408] The active organization a `/meta` request is scoped to: the
 * `tenantId` the identity resolver VETTED onto the caller's execution context
 * — ⛔ never the session's `activeOrganizationId` as stored.
 *
 * `resolveAuthzContext` (`@objectstack/core`) vets that claim: under a
 * wall-enforcing tenancy posture, a claim naming an organization the caller no
 * longer belongs to is DROPPED, and the request resolves with no active
 * organization at all (the fail-closed state every other layer reads). The
 * runtime dispatcher's `/meta` doors used to read the claim straight off the
 * auth service, so a member removed from an organization kept its metadata
 * partition there for the rest of the session. One source, both transports.
 * Since ADR-0131 D6 no `/meta` read or write carries it; the dispatcher's
 * `/packages` doors still do.
 *
 * `undefined` for an anonymous caller, a caller with no active organization,
 * and one whose claim was dropped — which are one fact to every consumer.
 */
export function metaCallerOrganizationId(caller: unknown): string | undefined {
    const tenantId = caller && typeof caller === 'object' ? (caller as { tenantId?: unknown }).tenantId : undefined;
    return typeof tenantId === 'string' ? tenantId : undefined;
}

// ── The verdict ───────────────────────────────────────────────────────────────

/**
 * Why a document is not served — DATA, written on each transport's own wire.
 *
 *  - `absent` — the transport's own "nothing behind this name" answer, byte for
 *    byte (ADR-0045 §3: an unpublished app is externally unobservable, and an
 *    absent optional service is a deployment fact, not a denial).
 *  - `app-permission` — `403 PERMISSION_DENIED`, the one withheld reason the
 *    #8013 ruling lets an app report as itself.
 *  - `audience-permission` — [#22639] a list view's or a dashboard's own
 *    `requiredPermissions` the caller does not all hold: the app arm's whole
 *    refusal, carried to the two types ruling 6095014058 (letter A) gated the
 *    same way — the same `403 PERMISSION_DENIED`, written in the same envelope.
 *  - `docs-audience` — ADR-0046 §6.7: `401 UNAUTHENTICATED` to an anonymous
 *    caller, `403 PERMISSION_DENIED` otherwise.
 */
export type MetaItemReadRefusal =
    | { reason: 'absent' }
    | { reason: 'app-permission'; status: 403; code: 'PERMISSION_DENIED'; message: string }
    | { reason: 'audience-permission'; status: 403; code: 'PERMISSION_DENIED'; message: string }
    | { reason: 'docs-audience'; status: 401; code: 'UNAUTHENTICATED'; message: string }
    | { reason: 'docs-audience'; status: 403; code: 'PERMISSION_DENIED'; message: string };

/**
 * What the gate answers for ONE document.
 *
 *  - `serve` — send `document`: the input, or the input minus what this
 *    caller may not read (the app nav filter, the dashboard widget gate).
 *  - `refuse` — send nothing of the document; `refusal` says what the
 *    transport writes instead.
 */
export type MetaItemReadVerdict =
    | { kind: 'serve'; document: any }
    | { kind: 'refuse'; refusal: MetaItemReadRefusal };

/**
 * [#20156] How a door runs {@link createMetaItemReadGate}.
 */
export interface MetaReadGatePolicy {
    /**
     * `all` — every gate the plain read runs, the ones that answer per
     * DEPLOYMENT included (ADR-0057 D10 `requiresService` on an app, its nav
     * entries and a dashboard's widgets; #7912 object servability). The
     * doors that serve the document a client RENDERS: the plain read (its
     * `?preview=draft` included) and `/published`.
     *
     * `per-caller` — only the gates whose verdict depends on who asks. The
     * doors that serve STORED versions — the layered view, `/diff`,
     * `/history`, `/audit`, and [#20290] the plain read's `?state=draft`
     * branch (the pending draft row). A per-deployment gate withholds nothing
     * from the caller, and applied to a stored version it reports the store wrongly (a
     * widget whose service is merely off here reads as never authored — and
     * Studio's designer, which loads the layered view and saves what it
     * loaded, would delete it).
     */
    arms: 'all' | 'per-caller';
    /**
     * The `app` arm (the unpublished gate, `requiredPermissions`, the
     * docs-audience entry arm, the dataset entry arm of
     * `./meta-app-nav-dataset-admission.ts`).
     *
     * `gate` — the plain read's app answer: its refusal, or the pruned app,
     * for EVERY caller, authors included: read-to-display is per user.
     *
     * `author-exempt` — [#20156] ruling 5856774816 (letter B, confirmed
     * 5856866273), ADR-0106 D4's shape carried from object schemas to apps:
     * read-to-edit is whole for whoever may edit. A caller the door hands in
     * with {@link MetaReadGateCaller.mayWriteItem} `true` — one the item's
     * save door admits — is served the STORED app, unpruned; every other
     * caller is served exactly `gate`'s answer, pruned. An app the plain read
     * refuses WHOLE (an app-level `requiredPermissions` the caller lacks →
     * `403`; an unpublished app to a non-builder → the absence answer,
     * ADR-0045 §3) is refused either way, author or not.
     *
     * Why the save door's answer, and not "platform administrator" (ruling
     * item 1): Studio's designer loads a stored version and saves back what
     * it loaded, so whoever may save an app must see all of it — pruned, the
     * save would delete the withheld entries silently. That makes "whoever
     * may write it sees it whole" true by construction, the same invariant
     * ADR-0106 D4 holds for object schemas.
     *
     * The exemption is a CALLER property: this member says only whether a
     * door honours it, and ⛔ no route test stands here. The doors that
     * serve STORED versions for authoring (the layered view, `/diff`, and
     * [#20290] the plain read's `?state=draft` branch — Studio's designers
     * merge the draft over the layered view and save it back) honour it; the
     * doors that serve the document a client renders (the plain read,
     * `/published`) and the event doors (`/history`, `/audit`) do not.
     * The census in `meta-alternate-door-read-gates.test.ts` pins both halves
     * on every door, and that the exemption reaches no other cell.
     *
     * [#22639] The same row governs a view CONTAINER's entries, for the same
     * reason: a container's `list` and `listViews` entries are pruned per
     * caller like an app's navigation entries, and Studio's designer saves
     * back the container it loaded. A caller the door hands in with
     * `mayWriteItem` reads the stored container whole on an `author-exempt`
     * door; a list view or a dashboard the plain read refuses WHOLE (its own
     * `requiredPermissions`) is refused on every door, author or not — the
     * app's whole refusal.
     */
    app: 'gate' | 'author-exempt';
}

/**
 * [#20156] The policy of the doors that serve STORED versions for authoring
 * — the layered view (`/layers`, `?layers=`), `/diff` and [#20290] the
 * plain read's `?state=draft` branch (the pending draft row, which Studio's
 * designers merge over the layered view and save back). One constant, so
 * they cannot come to disagree about the `app` row.
 *
 * `app: 'author-exempt'` — ruling 5856774816 (letter B, confirmed
 * 5856866273): a caller who may write the app (the door's own save
 * admission, carried on the caller as {@link MetaReadGateCaller.mayWriteItem})
 * reads the full stored version, and every other caller who may open the app
 * reads exactly what the plain read gives them, pruned. See
 * {@link MetaReadGatePolicy.app}.
 *
 * [#20320] Moved here from `RestServer`, unchanged, so the runtime
 * dispatcher's `?state=draft` item read runs the SAME constant instead of a
 * copy of it.
 */
export const STORED_VERSION_DOOR_POLICY: MetaReadGatePolicy = Object.freeze({
    arms: 'per-caller',
    app: 'author-exempt',
});

// ── The gates' types ──────────────────────────────────────────────────────────

/**
 * [#7912] The nav-servability gate handed to `filterAppForUser`: given the
 * `objectName` a `type: 'object'` entry targets (and the entry itself, for the
 * diagnostic), answer whether the destination can serve a `list`.
 *
 * `true` = serve the entry. That includes every case this layer cannot judge —
 * an object absent from metadata, or metadata that could not be read at all —
 * because the gate is a SURFACE-AREA control, not an authorization boundary,
 * and the same fail-open reasoning `loadObjectItems` records applies here.
 *
 * `appName` is passed in rather than captured because ONE gate serves the whole
 * app list: the list route resolves object metadata once and gates every app
 * with the same closure, so the app being filtered is a per-call fact.
 */
export type NavServabilityGate = (objectName: string, entry: any, appName: string) => boolean;

/**
 * [ADR-0046 §6.7] One request's docs-audience view of one caller — THE
 * resolution behind every audience-gated docs answer this server gives: the
 * `/meta/doc` list, the `/meta/doc/:name` read, the `/meta/book/:name/tree`
 * read and the app-nav `doc` arm ({@link NavDocAudienceGate}). Built by
 * `resolveDocsAudience` from the environment's books; every verdict below is a
 * `@objectstack/spec/system` helper asked with this caller, so the four answers
 * cannot drift apart — there is no second resolver to drift.
 */
export interface DocsAudience {
    /** The caller as the audience helpers see it (holdings resolved only when a `{ permissionSet }` or `{ systemPermission }` book exists). */
    readonly caller: AudienceCaller;
    /**
     * The fast path: an authenticated caller and no gated book anywhere (every
     * book's audience is absent, `org` or `public`), so every doc's effective
     * audience admits them and no doc corpus is needed to say so. An audience
     * shape this gate does not know is gated: judged, never skipped.
     */
    readonly allReadable: boolean;
    /**
     * The book `name` names: a declared book, else the implicit per-package book
     * (§6.4). `among`, when given, is the audience-shaped list the declared book is
     * picked from (one package's books) — it picks the book and nothing else: the
     * audience is always judged by every book this view was built over.
     */
    bookNamed(name: string, among?: readonly any[]): Book & { _packageId?: string };
    /** Whether the book's OWN audience admits this caller — the gate on the whole tree. */
    admitsBook(book: Book): boolean;
    /**
     * The per-doc verdicts over `corpus` — the spec's
     * {@link DocAudienceReader}: a doc's effective audience (the union over
     * the books claiming it; unclaimed → `org`) admits this caller. A served
     * doc is asked by its identity ({@link docIdentityOf}: its owning package
     * and its name), so a package book's claim never reaches the
     * environment's own doc of the same name; a tree entry or a book's page
     * by the doc the book resolved it to ({@link readablePlacedDoc}); a nav
     * `doc` target as the bare address it opens. Build it once
     * per corpus and ask it per doc — building it resolves every book against
     * the whole corpus.
     */
    docReader(corpus: ResolverDoc[]): DocAudienceReader;
    /**
     * `book` resolved over `docs`, narrowed to the entries this caller may read
     * — exactly the body `GET /meta/book/:name/tree` serves once the book's own
     * audience has admitted the caller. Its *Uncategorized* group holds only
     * the docs NO book of this audience claims (#27091), so a sibling book's
     * pages never land there. `canRead` is a {@link docReader} over
     * the same `docs` when the caller already holds one. `tellUnreached`, when
     * given, is handed the docs a `'public'` book names but does not reach
     * (`BookPlacement.unreached`, listed only when asked); `tellUnopened`, when
     * given, the docs the book lists but whose governing books do not open to
     * its audience ({@link listUnopenedBookDocs}, computed only when asked).
     */
    readableTree(
        book: Book & { _packageId?: string },
        docs: ResolverDoc[],
        canRead?: DocAudienceReader,
        tellUnreached?: (unreached: readonly UnreachedBookDoc[]) => void,
        tellUnopened?: (unopened: readonly UnopenedBookDoc[]) => void,
    ): ResolvedBook;
    /**
     * The book's PAGES this caller may read: the names `book` claims over
     * `docs` (`resolveBookClaimedDocs`, read off the same placement) whose
     * doc, as the book resolved it, passes the per-doc reader by its identity
     * ({@link readablePlacedDoc}). The tree's synthetic
     * *Uncategorized* group is not among them: the spec defines those orphans
     * as a rendering convenience, "not an authored membership claim".
     */
    readablePages(
        book: Book & { _packageId?: string },
        docs: ResolverDoc[],
        canRead?: DocAudienceReader,
    ): string[];
}

/**
 * [#19790] The docs-audience gate handed to `filterAppForUser`: given a
 * `type: 'doc'` nav entry, answer whether the caller may read what it opens.
 * `true` = serve the entry. Built once per request from ONE
 * {@link DocsAudience}, so it serves the whole app list the way
 * {@link NavServabilityGate} does.
 *
 * Unlike that gate and the ADR-0057 D10 service gate, the arm it feeds FAILS
 * CLOSED: this is an authorization boundary (the entry names a book or doc the
 * caller may not read), so an absent gate prunes every `doc` entry rather than
 * serving it.
 */
export type NavDocAudienceGate = (entry: any) => boolean;

// ── The metadata reads the gates take as input ────────────────────────────────

/**
 * Load the object metadata items for the current protocol/environment,
 * coerced to a plain array. Returns `[]` when metadata is unavailable so
 * callers fail OPEN (the data call itself needs the same metadata and will
 * surface any real error). Read by the nav-servability gate, and by
 * {@link loadObjectItem} for a protocol with no by-name read; the exposure
 * gate of every data door, the cross-object batch route's per-op gate
 * included, reads its object by name through {@link loadObjectItem}.
 */
export async function loadObjectItems(source: MetaReadGateListSource): Promise<any[]> {
    try {
        const r: any = await source.listMetaItems('object');
        return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
    } catch (err) {
        // [#3545] The API-exposure gate fails OPEN when object metadata can't
        // be read: the exposure whitelist is a SURFACE-AREA control, not the
        // authorization boundary (auth + CRUD/FLS/RLS still enforce on the
        // data call, which needs the same metadata and surfaces the real
        // error), and failing closed here would 405 every request during the
        // normal cold-start window. But a THROWN read is a real fault
        // (metadata store down / corrupt schema doc), NOT a legitimately-empty
        // registry (a `[]` return, e.g. a fresh deployment) — so LOG it. Left
        // silent, a persistent metadata outage, during which the gate allows
        // every operation unchecked, is indistinguishable from healthy
        // operation. Still returns `[]` (fail-open preserved). See #3545.
        logWarn(
            '[REST] api-exposure gate: object metadata read failed — failing open ' +
                '(auth + CRUD/FLS/RLS still enforce on the data call)',
            (err as Error)?.message ?? err,
        );
        return [];
    }
}

/**
 * [#24031] The ONE object the API-exposure gate judges, read by name — or
 * `undefined` when no object is behind the name (no declared exposure policy,
 * so the gate passes the request on, #3770).
 *
 * The gate used to ask {@link loadObjectItems} and search the list for the
 * name. The list read serves every object decorated, and the decoration is a
 * full schema diagnostic of each one, so every `/data` request paid a
 * diagnostic pass over the whole registry to read one object's `enable`. The
 * by-name read decorates only the object it serves, and [#24535] its execution
 * face, which REST hands in where the protocol has one, decorates nothing.
 *
 * The answers are the list's, save the first:
 *
 *  - [#27729] Whatever item the by-name read serves counts, under whichever
 *    name it carries. That read resolves a legacy `ns__short` object from its
 *    short name exactly as the data door's `registry.getObject` does, so the
 *    gate judges the `enable` of the object the data call will then serve. It
 *    used to count the item only under the requested name, and a short name
 *    therefore walked past the `enable` of the `ns__short` object behind it.
 *    The list (below) carries no such resolution, and is asked only by a
 *    protocol with no by-name read.
 *  - A THROWN read fails OPEN and logs, as {@link loadObjectItems} does and
 *    for the reason it records (#3545); "no object" is an answer, not a fault,
 *    and logs nothing.
 *  - A source with no by-name read (`getObjectItem` absent) asks the list, as
 *    before.
 *  - [#7557, #24097] A read refused `OBJECT_PACKAGE_DISABLED` is "no object
 *    here", as the list read omits that object: no declared exposure policy to
 *    judge, nothing failed, so nothing is logged. The data plane then refuses
 *    the request with that same code.
 *
 * ⛔ Nothing here is cached: each request reads the object's current
 * document, so a metadata change is honoured on the next request.
 */
export async function loadObjectItem(source: MetaReadGateListSource, name: string): Promise<any | undefined> {
    if (typeof source.getObjectItem !== 'function') {
        return (await loadObjectItems(source)).find((o: any) => o?.name === name);
    }
    try {
        const envelope: any = await source.getObjectItem(name);
        const item = envelope?.item;
        return item !== null && typeof item === 'object' ? item : undefined;
    } catch (err) {
        if ((err as { code?: unknown } | null)?.code === 'OBJECT_PACKAGE_DISABLED') return undefined;
        logWarn(
            '[REST] api-exposure gate: object metadata read failed — failing open ' +
                '(auth + CRUD/FLS/RLS still enforce on the data call)',
            (err as Error)?.message ?? err,
        );
        return undefined;
    }
}

/** Whether any of these books carries a `{ permissionSet }` audience. */
export function anyPermissionSetAudience(books: readonly any[]): boolean {
    return books.some(
        (b) => b && typeof b === 'object' && b.audience && typeof b.audience === 'object'
            && typeof b.audience.permissionSet === 'string',
    );
}

/** Whether any of these books carries a `{ systemPermission }` audience (ADR-0046 §6.7). */
export function anySystemPermissionAudience(books: readonly any[]): boolean {
    return books.some(
        (b) => b && typeof b === 'object' && b.audience && typeof b.audience === 'object'
            && typeof b.audience.systemPermission === 'string',
    );
}

/** Coerce a getMetaItems result (array | {items}) into an array. */
export function metaItemsArray(raw: unknown): any[] {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && Array.isArray((raw as any).items)) return (raw as any).items;
    return [];
}

/** Shape a book list for the audience resolver: `_packageId` provenance also as `packageId`. */
export function audienceBooksOf(raw: unknown): any[] {
    return metaItemsArray(raw).map((b: any) =>
        b && typeof b === 'object' ? { ...b, packageId: b._packageId } : b,
    );
}

/**
 * The doc header the audience resolver reads — name, the placement keys a
 * book rule matches on, and provenance. Nothing rendered: a doc's label
 * orders a group, but never decides which book claims it.
 */
export function docCorpusOf(list: readonly any[]): ResolverDoc[] {
    return list
        .filter((d: any) => d && typeof d === 'object')
        .map((d: any) => ({
            name: d.name,
            group: d.group,
            tags: d.tags,
            order: d.order,
            packageId: d._packageId,
        }));
}

/**
 * [ADR-0046 §6.7] A served doc's identity — the envelope it is served under:
 * its stamped `_packageId` (absent: the environment's own doc, bound to no
 * package) and its name. The audience a read gives a doc is that doc's, never
 * a namesake's: a package book's claim reaches its own package's doc only.
 */
function docIdentityOf(doc: any): { name: string; packageId?: string } {
    const packageId = typeof doc?._packageId === 'string' && doc._packageId.length > 0 ? doc._packageId : undefined;
    return { name: doc?.name, ...(packageId ? { packageId } : {}) };
}

/**
 * [ADR-0046 §6.7] Whether a caller may read what a book placed under `name`:
 * the doc the book resolved it to, by that doc's identity — the verdict the
 * doc's own read gives it, never a namesake's; a page the corpus does not
 * hold (`doc` undefined), by its name.
 */
function readablePlacedDoc(read: DocAudienceReader, name: string, doc: ResolverDoc | undefined): boolean {
    if (!doc) return read.name(name);
    return read.doc({ name: doc.name, ...(doc.packageId ? { packageId: doc.packageId } : {}) });
}

/** The reader of the fast path: every doc's effective audience admits the caller. */
const READS_EVERY_DOC: DocAudienceReader = { name: () => true, doc: () => true, address: () => true };

/**
 * A `getMetaItems` list read that REPORTS a thrown read as `{ fault }`
 * rather than swallowing it. The two docs-audience reads below go through
 * here so each caller chooses HOW an unreadable gate input fails closed —
 * never whether: the doc reads hand the fault to the caller
 * ({@link fetchAudienceBooks}, the `/meta/doc/:name` corpus read), and the
 * app-nav gate prunes every `doc` entry of one response
 * ({@link resolveNavDocAudience}). ⛔ No caller reads a fault as an empty
 * list: an empty book list is "no gated book anywhere" and an empty corpus
 * is "every doc unclaimed, so `org`" — both GRANT.
 *
 * A transport whose protocol has no list read at all REJECTS here (it is
 * `async`, so the throw below becomes the rejection) rather than answering an
 * empty list — the same fail-closed direction as a thrown read.
 */
async function readMetaList(
    source: MetaReadGateListSource,
    type: 'book' | 'doc',
): Promise<{ items: any[] } | { fault: unknown }> {
    const pending = source.listMetaItems(type);
    if (pending === undefined) {
        throw new TypeError(`No metadata list read is available to resolve the '${type}' audience input.`);
    }
    return pending.then(
        (raw: unknown) => ({ items: metaItemsArray(raw) }),
        (fault: unknown) => ({ fault }),
    );
}

/** Every book of the environment, audience-shaped; `{ fault }` when the read throws. */
export async function readAudienceBooks(
    source: MetaReadGateListSource,
): Promise<{ items: any[] } | { fault: unknown }> {
    const read = await readMetaList(source, 'book');
    return 'fault' in read ? read : { items: audienceBooksOf(read.items) };
}

/** Every doc of the environment as the resolver's corpus; `{ fault }` when the read throws. */
export async function readDocCorpus(
    source: MetaReadGateListSource,
): Promise<{ items: ResolverDoc[] } | { fault: unknown }> {
    const read = await readMetaList(source, 'doc');
    return 'fault' in read ? read : { items: docCorpusOf(read.items) };
}

/**
 * Fetch every book of the environment, shaped for the audience resolver,
 * for the `/meta/doc` list and `/meta/doc/:name` reads. A read that throws
 * THROWS its own fault (ADR-0046 §6.7, fail closed per ADR-0049).
 *
 * It used to answer `[]`, and `[]` is not "unknown" to the resolver — it
 * is "no `{ permissionSet }` book anywhere", which puts an authenticated
 * caller on the fast path where every doc is readable. So a store fault
 * on this read served a set-gated doc, body and all, to a non-holder and
 * listed it for them. The books are an input to the audience decision; a
 * decision whose input could not be read is not made.
 *
 * Rethrown, not mapped to a deny: the fault reaches the route's
 * `handleRouteError`, so these reads answer a book-read fault exactly as
 * `GET /meta/book/:name/tree` — whose book read has always propagated —
 * and as the `/meta/doc` list's own doc read do (`503
 * SERVICE_UNAVAILABLE` for `metadata-protocol`'s store fault). One fault,
 * one answer across the docs doors, and an outage never reads as an
 * authorization verdict (a 403 would tell a holder they hold nothing) nor
 * as an empty list (every doc pruned is "this environment has no docs").
 * The app-nav gate reads {@link readAudienceBooks} directly because a nav
 * response is a composite: it drops the `doc` entries and serves the rest.
 */
export async function fetchAudienceBooks(source: MetaReadGateListSource): Promise<any[]> {
    const read = await readAudienceBooks(source);
    if ('fault' in read) throw read.fault;
    return read.items;
}

// ── The docs audience ─────────────────────────────────────────────────────────

/**
 * [ADR-0046 §6.7] The audience-evaluation view of the caller for book/doc
 * gating. `permissionSets` resolves through the security service's
 * `resolvePermissionSetNames` — the SAME resolution as data-plane
 * enforcement (positions expanded, additive baseline), so the docs gate
 * can never drift from it. `permissionSets` stays undefined when the
 * service is absent or resolution fails; `audienceAllows` then DENIES
 * permission-set-gated audiences (fail closed, ADR-0049). Resolution is
 * skipped unless `needPermissionSets` — callers pass true only when a
 * `{ permissionSet }` audience is actually in play.
 *
 * `systemPermissions` (asked only with `needSystemPermissions`, when a
 * `{ systemPermission }` audience is in play) is the caller's own
 * capability list — the one {@link holdsRequiredPermissions} reads for an
 * app's `requiredPermissions`, so a manual gated on `setup.access` opens for
 * exactly the callers the Setup app opens for — unless the transport names
 * other holdings ({@link MetaReadGateAudienceSources.resolveAudienceSystemPermissions}).
 * Not a list, or a rejecting read: undefined, and those audiences deny.
 */
export async function resolveAudienceCaller(
    sources: MetaReadGateAudienceSources,
    opts: { needPermissionSets: boolean; needSystemPermissions?: boolean },
): Promise<{ authenticated: boolean; permissionSets?: string[]; systemPermissions?: string[] }> {
    const ctx = await sources.resolveCaller();
    const authenticated = !!ctx?.userId;
    if (!authenticated) return { authenticated };
    const caller: { authenticated: boolean; permissionSets?: string[]; systemPermissions?: string[] } = { authenticated };
    if (opts.needSystemPermissions) {
        try {
            const held = sources.resolveAudienceSystemPermissions
                ? await sources.resolveAudienceSystemPermissions()
                : ctx?.systemPermissions;
            if (Array.isArray(held)) {
                caller.systemPermissions = held.filter((p): p is string => typeof p === 'string');
            }
        } catch {
            // unresolved holdings → `{ systemPermission }` audiences deny
        }
    }
    if (!opts.needPermissionSets) return caller;
    try {
        const svc = await sources.resolveSecurityService();
        if (!svc || typeof svc.resolvePermissionSetNames !== 'function') return caller;
        const names = await svc.resolvePermissionSetNames(ctx);
        caller.permissionSets = Array.isArray(names) ? names : [];
    } catch {
        // unresolved holdings → gated audiences deny
    }
    return caller;
}

/**
 * [ADR-0046 §6.7] Build THE {@link DocsAudience} for this request's caller
 * over `books` (audience-shaped, {@link audienceBooksOf}).
 *
 * Every audience-gated docs answer goes through here — the `/meta/doc`
 * list, `/meta/doc/:name`, `/meta/book/:name/tree` and the app-nav `doc`
 * arm, on both transports — so "may this caller read it" has one
 * implementation, spelled in the spec's own helpers (`audienceAllows`,
 * `resolveDocAudienceReader`, `resolveBookPlacement`,
 * `deriveImplicitPackageBook`).
 *
 * Holdings are resolved only when a `{ permissionSet }` or
 * `{ systemPermission }` book exists, and unresolvable holdings deny those
 * audiences ({@link resolveAudienceCaller}, fail closed per ADR-0049). The
 * fast path is the doc list's own: when every book's audience admits a
 * signed-in caller who holds nothing, an authenticated caller reads every doc,
 * so `docReader` needs no corpus and `readableTree` filters nothing. That
 * question is asked of `audienceAllows` itself, ⛔ never of a list of the
 * gated shapes: an audience shape this server does not know turns the fast
 * path off and is judged, and denied, by the resolver. (A `null` audience is
 * absent, as the resolver reads it.)
 */
export async function resolveDocsAudience(
    sources: MetaReadGateAudienceSources,
    books: readonly any[],
): Promise<DocsAudience> {
    const {
        audienceAllows, resolveDocAudienceReader, resolveBookPlacement, deriveImplicitPackageBook,
    } = await import('@objectstack/spec/system');
    const setGated = anyPermissionSetAudience(books);
    const capabilityGated = anySystemPermissionAudience(books);
    const gated = books.some(
        (b) => b && typeof b === 'object' && !audienceAllows(b.audience ?? undefined, { authenticated: true }),
    );
    const caller = await resolveAudienceCaller(sources, {
        needPermissionSets: setGated,
        needSystemPermissions: capabilityGated,
    });
    const allReadable = caller.authenticated && !gated;
    const docReader = (corpus: ResolverDoc[]): DocAudienceReader => {
        if (allReadable) return READS_EVERY_DOC;
        const reader = resolveDocAudienceReader(books as any, corpus, caller);
        // Untyped stored documents and nav entries reach here: a target that
        // is not a name names no doc a caller could be served, so it is read
        // as `org` — the resolver's own default for a doc it has no entry for.
        const named = (n: unknown): n is string => typeof n === 'string';
        return {
            name: (n) => (named(n) ? reader.name(n) : reader.name('')),
            doc: (d) => (named(d?.name) ? reader.doc(d) : reader.name('')),
            address: (n) => (named(n) ? reader.address(n) : reader.name('')),
        };
    };
    return {
        caller,
        allReadable,
        bookNamed: (name: string, among: readonly any[] = books) =>
            among.find((b: any) => b && b.name === name) ?? deriveImplicitPackageBook(name, name),
        admitsBook: (book: Book) => audienceAllows(book?.audience, caller),
        docReader,
        readableTree: (book, docs, canRead, tellUnreached, tellUnopened) => {
            // [#27091] Every book this audience was built over judges the
            // *Uncategorized* catch-all, so a doc a sibling book places is not
            // this book's orphan (ADR-0046 §6.4).
            const placement = resolveBookPlacement(book, docs, book._packageId, books);
            tellUnreached?.(placement.unreached);
            tellUnopened?.(listUnopenedBookDocs(book, placement.pages, (who) =>
                resolveDocAudienceReader(books as any, docs, who)));
            const tree = placement.tree;
            // The fast path serves the tree whole — no entry can fail an
            // audience every doc passes, and the empty-group drop below is
            // part of the narrowing, not of the tree.
            if (allReadable) return tree;
            const read = canRead ?? docReader(docs);
            // An entry is asked as the doc THIS book resolved it to, by that
            // doc's identity — the verdict its read gives it — whether the
            // book claims it, places it without claiming (a group keyed
            // `uncategorized`, the implicit per-package book) or catches it as
            // an orphan; so an entry never refuses on fetch.
            const narrowed = tree.groups.map((g) => ({
                ...g,
                entries: g.entries.filter((e) => !e.doc || readablePlacedDoc(read, e.doc, placement.docOf(e))),
            }));
            // Nothing withheld from a signed-in caller: the fast path's answer,
            // its empty groups included. A gate on some other book says nothing
            // about this one, so it must not hide that a group matches no doc.
            const withheld = narrowed.some((g, i) => g.entries.length < tree.groups[i]!.entries.length);
            if (caller.authenticated && !withheld) return tree;
            tree.groups = narrowed.filter((g) => g.entries.some((e) => e.doc || e.href));
            return tree;
        },
        readablePages: (book, docs, canRead) => {
            const read = canRead ?? docReader(docs);
            const { pages } = resolveBookPlacement(book, docs, book._packageId);
            return [...pages]
                .filter(([name, placed]) =>
                    placed.length === 0
                        ? readablePlacedDoc(read, name, undefined)
                        : placed.some((d) => readablePlacedDoc(read, name, d)))
                .map(([name]) => name);
        },
    };
}

// ── THE audience predicate ────────────────────────────────────────────────────

/**
 * [#22639] THE `requiredPermissions` predicate: does a caller holding
 * `sysPerms` (their `systemPermissions`) hold EVERY capability `required`
 * names? Absent, not a list, or empty: no gate, `true`.
 *
 * One predicate for every carrier of the key this gate reads — an app and its
 * navigation entries ({@link filterAppForUserWithReason}), a list view
 * ({@link filterViewForUser}, {@link filterObjectListViewsForUser}) and a
 * dashboard ({@link createMetaItemReadGate}, {@link createMetaListReadGate}).
 * Ruling 6095014058 (letter A) gave the list view and the dashboard the key
 * "with the same shape and semantics as the app, navigation-item, action
 * (ADR-0066 D4) and record-block (#18159) keys: a list of capabilities, all
 * required", and triage's direction for its server half was "one predicate,
 * shared with the app arm … ⛔ No second evaluator, and ⛔ no any-of (B was not
 * taken)". So ALL is the only reading: "or" is one capability the application
 * grants to several permission sets.
 *
 * A name that is not a string is held by nobody, so it denies — the reading
 * the app arm has always given it.
 */
export function holdsRequiredPermissions(required: unknown, sysPerms: ReadonlySet<string>): boolean {
    return !Array.isArray(required) || required.every((p: unknown) => sysPerms.has(p as string));
}

/**
 * [#22639] The capabilities {@link holdsRequiredPermissions} reads for one
 * caller, or `null` when no user is signed in — and then no audience arm
 * gates anything, exactly as the app arm has always answered (an anonymous
 * caller is refused before any `/meta` read but a book's or a doc's, on both
 * transports, so `null` here is a system caller with no user).
 */
function callerSystemPermissions(ctx: MetaReadGateCaller | undefined): Set<string> | null {
    if (!ctx?.userId) return null;
    return new Set<string>(Array.isArray(ctx.systemPermissions) ? ctx.systemPermissions : []);
}

/**
 * The sentence a refusal of this gate carries: ONE key of the operation
 * catalog, in the language the request asked for
 * ({@link MetaReadGateAudienceSources.requestLocale}), else the caller's
 * (`ExecutionContext.locale`, which the shared assembler resolved from the
 * request's `Accept-Language`, then the `localization` settings), else `en`.
 *
 * [#30126 row 12] A `403 PERMISSION_DENIED` renders `permission_denied`, and
 * [#45077] a `docs-audience` refusal one of the `docs_*_required` keys — the one
 * catalog plugin-security's object and capability refusals render, ⛔ never a
 * second one here. It names nothing, as those keys never do
 * (`operation-message.ts` states why): the caller already knows which app,
 * dashboard, view or manual they opened, and its API name (`com.objectstack.setup`)
 * is exactly the vocabulary that must not reach a person. The name stays on
 * the request URL.
 *
 * Resolution is `renderOperationMessage`'s: the deployment's
 * `errors.KEY` override where the transport hands a lookup in,
 * then the built-in catalog for the locale, then `en`.
 */
async function refusalMessage(
    sources: MetaReadGateAudienceSources,
    ctx: MetaReadGateCaller | undefined,
    messageKey: 'permission_denied' | DocsRefusalMessageKey,
): Promise<string> {
    // Both ports are guarded: a refusal's wording must not turn a 403 into a 500.
    let requested: string | undefined;
    try {
        requested = sources.requestLocale?.();
    } catch {
        requested = undefined;
    }
    const locale = requested
        ?? (typeof ctx?.locale === 'string' && ctx.locale.length > 0 ? ctx.locale : undefined);
    let translate: MetaReadGateMessageTranslator | undefined;
    try {
        translate = await sources.resolveMessageTranslator?.();
    } catch {
        translate = undefined;
    }
    return renderOperationMessage({ messageKey }, { locale, translate });
}

/** [#22639] The by-name refusal of a list view or a dashboard the caller may not open — the app arm's whole refusal (#8013). */
async function audienceRefusal(
    sources: MetaReadGateAudienceSources,
    ctx: MetaReadGateCaller | undefined,
): Promise<MetaItemReadRefusal> {
    return {
        reason: 'audience-permission', status: 403, code: 'PERMISSION_DENIED',
        message: await refusalMessage(sources, ctx, 'permission_denied'),
    };
}

// ── The list view and object filters ─────────────────────────────────────────

/**
 * [#22639] A `Record<key, list view>` — a view container's `listViews`, or an
 * object's own — minus the entries whose `requiredPermissions` the caller does
 * not all hold. The SAME record when nothing is withheld; a copy otherwise
 * (the input is the shared cache's copy and is never mutated). An emptied
 * record stays an empty record: filtering reports what the caller may not see,
 * it does not tidy the metadata (the `areas[]` rule in
 * {@link filterAppForUserWithReason}).
 */
function pruneListViewRecord(record: unknown, sysPerms: ReadonlySet<string>): unknown {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
    let out: Record<string, unknown> | undefined;
    for (const [key, view] of Object.entries(record as Record<string, unknown>)) {
        if (!view || typeof view !== 'object') continue;
        if (holdsRequiredPermissions((view as { requiredPermissions?: unknown }).requiredPermissions, sysPerms)) continue;
        out ??= { ...(record as Record<string, unknown>) };
        delete out[key];
    }
    return out ?? record;
}

/**
 * [#22639] Filter ONE `view` document by the caller's capabilities — the list
 * view audience gate (`ListViewSchema.requiredPermissions`, ruling 6095014058,
 * letter A).
 *
 * A `view` document is one of two things, classified by `isContainer` (the
 * spec's `isAggregatedViewContainer`, handed in so this stays synchronous —
 * ⛔ never a second classifier):
 *
 *  - **ONE view** — a view item (`viewKind` + `config`: its list body, and so
 *    its key, sits under `config`), or a flattened overlay (the list keys at the
 *    top level). It is served whole or not at all: `null` when the caller does
 *    not hold every capability its body names. Each position the key is
 *    declared at is asked; a document carries the one its shape declares.
 *  - **A view CONTAINER** — a `defineView` document, which the registry files
 *    under the object it binds and serves on the same type. It is never
 *    withheld whole (it declares no audience of its own): its `list` and each
 *    `listViews` entry the caller does not hold are pruned, like an app's
 *    navigation entries. The views the container EXPANDS to are separate
 *    `<object>.<key>` items, each judged as ONE view above with the same body,
 *    so the container and its items cannot disagree.
 *
 * The same reference when nothing is withheld; never mutates its input.
 */
export function filterViewForUser(
    item: any,
    sysPerms: ReadonlySet<string>,
    isContainer: (item: unknown) => boolean,
): any | null {
    if (!item || typeof item !== 'object') return item;
    if (isContainer(item)) {
        let out = item;
        const list = item.list;
        if (list && typeof list === 'object' && !holdsRequiredPermissions(list.requiredPermissions, sysPerms)) {
            const { list: _withheld, ...rest } = item;
            out = rest;
        }
        const listViews = pruneListViewRecord(item.listViews, sysPerms);
        return listViews === item.listViews ? out : { ...out, listViews };
    }
    const config = item.config && typeof item.config === 'object' ? item.config : undefined;
    return holdsRequiredPermissions(item.requiredPermissions, sysPerms)
        && holdsRequiredPermissions(config?.requiredPermissions, sysPerms)
        ? item
        : null;
}

/**
 * [#22639] An OBJECT document minus the `listViews` entries the caller does not
 * hold — the list view audience gate on the door ruling 6095014058's scope
 * note added: an object's own list views are served inside `/meta/object`,
 * never as `/meta/view` items, and `ObjectListViewSchema` declares the same
 * key (the scope note `6096254862`, item 1). The same reference when nothing
 * is withheld.
 *
 * Asked only for a caller ADR-0106 D4 does not exempt — see the `object` arm
 * of {@link createMetaItemReadGate}.
 */
export function filterObjectListViewsForUser(item: any, sysPerms: ReadonlySet<string>): any {
    if (!item || typeof item !== 'object') return item;
    const listViews = pruneListViewRecord(item.listViews, sysPerms);
    return listViews === item.listViews ? item : { ...item, listViews };
}

/**
 * [#22639] The list views the audience gate withheld from `stored` when it
 * served `served` — `list` for a container's default list view, and
 * `listViews.<key>` for each named one — sorted. Empty when nothing was
 * withheld. The validator a cached read folds in (`RestServer`'s cached plain
 * read): the gate varies the body per caller, so the shared ETag of the stored
 * body must vary with what it withheld, exactly as ADR-0106 D3 folds a
 * caller's field visibility.
 */
export function withheldListViewNames(stored: unknown, served: unknown): string[] {
    if (!stored || typeof stored !== 'object' || stored === served) return [];
    const before = stored as Record<string, unknown>;
    const after = (served && typeof served === 'object' ? served : {}) as Record<string, unknown>;
    const out: string[] = [];
    if (before.list && typeof before.list === 'object' && !('list' in after)) out.push('list');
    const keysOf = (v: unknown): string[] => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : []);
    const kept = new Set(keysOf(after.listViews));
    for (const key of keysOf(before.listViews)) if (!kept.has(key)) out.push(`listViews.${key}`);
    return out.sort();
}

// ── The skill instructions strip ──────────────────────────────────────────────

/**
 * [#40942] The capabilities that admit a caller to a `skill` item's
 * `instructions` — the maintainer's decision
 * 「只对成员藏技能指令」. The same pair `RestServer`'s authoring-trail admission
 * (`AUTHORING_TRAIL_READ_CAPABILITIES`) reads: `setup.access`, which
 * organization administrators hold by role, is not one. Every caller the
 * `/meta` save door admits by capability (`manage_metadata`) is, so a skill
 * loaded to be edited and saved back is always read whole.
 */
export const SKILL_INSTRUCTIONS_READ_CAPABILITIES: readonly string[] = HANDLER_SOURCE_READ_CAPABILITIES;

/**
 * [#40942] May this caller read a skill's `instructions`? A holder of one of
 * {@link SKILL_INSTRUCTIONS_READ_CAPABILITIES}, read through
 * {@link callerSystemPermissions}, the one caller reading every arm of these
 * gates asks — so a caller with no signed-in user is the system caller it is
 * on every arm (an anonymous request is refused before any `/meta` read of a
 * skill, on both transports) and reads the skill whole. Anything else — a
 * member, a `setup.access`-only administrator — is served it without.
 */
export function mayReadSkillInstructions(caller: unknown): boolean {
    const sysPerms = callerSystemPermissions(caller as MetaReadGateCaller | undefined);
    return !sysPerms || SKILL_INSTRUCTIONS_READ_CAPABILITIES.some((p) => sysPerms.has(p));
}

/**
 * [#40942] A skill as a caller {@link mayReadSkillInstructions} does not admit
 * is served it: without its `instructions` key, every other key as stored. The
 * same object when it carries none; the input is never mutated, so the store
 * and the runtime that loads skills from it (the `ask` prompt assembly,
 * package skills) read the whole item, as before.
 */
export function withoutSkillInstructions<T>(document: T): T {
    if (!document || typeof document !== 'object' || Array.isArray(document)) return document;
    if (!Object.prototype.hasOwnProperty.call(document, 'instructions')) return document;
    const { instructions: _withheld, ...rest } = document as Record<string, unknown>;
    return rest as T;
}

/**
 * [#40942] What the skill strip withheld from `stored` when the gate served
 * `served`: `['instructions']`, or empty. The plain read's cached arm folds it
 * into its shared validator beside {@link withheldListViewNames}, so a member
 * and an author are never answered one `ETag` for two different bodies.
 */
export function withheldSkillInstructions(stored: unknown, served: unknown): string[] {
    if (!stored || typeof stored !== 'object' || stored === served) return [];
    if (!Object.prototype.hasOwnProperty.call(stored, 'instructions')) return [];
    const kept = !!served && typeof served === 'object' && Object.prototype.hasOwnProperty.call(served, 'instructions');
    return kept ? [] : ['instructions'];
}

// ── The app and dashboard filters ─────────────────────────────────────────────

/**
 * {@link filterAppForUser}, plus WHICH gate withheld the app.
 *
 * `filterAppForUser` filters an `App` metadata item by the current user's
 * `systemPermissions`:
 *
 * - Drops the app entirely when it is UNPUBLISHED (`_unpublished: true`,
 *   ADR-0045 §3) and the caller is not a builder. Note the key: `hidden` is
 *   navigation presentation and is deliberately NOT consulted (#4829).
 * - Drops the app entirely if its top-level `requiredPermissions` are not
 *   a subset of the user's system permissions.
 * - Recursively strips child navigation entries (groups, items) whose
 *   `requiredPermissions` are not satisfied. Empty groups collapse so
 *   the sidebar doesn't render a label with no children — [#7380] a
 *   `type: 'group'` with no SURVIVING children is dropped whether it was
 *   emptied by the gate or authored `children: []`. Only `group` collapses;
 *   an `object` entry is its own target and is served however many children
 *   it has. See the rule at the `filterNav` branch for the measurement.
 * - [#4722] Applies the SAME item gate to every `areas[].navigation` tree.
 *   Both trees are the same shape and the keys mean the same thing in both,
 *   so `filterNav` is reused — there is deliberately no second
 *   implementation to drift. Before this, an item gated inside an area was
 *   enforced by the shell alone: the entry (with its `objectName` /
 *   `pageName` / `componentRef` target) still shipped in the `/meta` body,
 *   so reading the JSON defeated it.
 * - [#7912] SERVABILITY: drops a `type: 'object'` entry whose destination
 *   object could not answer a `list` for anyone — see `servabilityGate`.
 * - [#19790] DOCS AUDIENCE (ADR-0046 §6.7): drops a `type: 'doc'` entry the
 *   caller may not read — see `docAudienceGate`. Fails CLOSED, unlike the
 *   two gates above: no gate means every `doc` entry is dropped.
 * - [#42700] DATASET ADMISSION: drops a `type: 'dashboard'` entry, and a
 *   `type: 'report'` entry that names its report, when this caller is refused
 *   EVERY dataset behind it — see `datasetAdmissionGate`, built by
 *   `./meta-app-nav-dataset-admission.ts`. Fails OPEN: one readable part, or
 *   anything undecided, keeps the entry.
 *
 * NOT gated here: `visible` (CEL) at any level, and `requiresObject` — both
 * are still evaluated client-side only. That asymmetry is deliberate and
 * pinned in `rest.test.ts`: server-side CEL needs a bound `user` context
 * that this layer does not have, and is its own change.
 *
 * ⚠️ [#7912] `requiresObject` STAYS on that list, and the servability gate
 * is not it wearing a new hat. `requiresObject` asks whether the named
 * object is REGISTERED — a question about deployment composition, whose
 * answer this filter deliberately leaves to the client (the maintainer
 * ruling of 2026-08-12 rejected re-meaning the key server-side precisely
 * because the docblock calls that asymmetry deliberate). The servability
 * gate asks a different question of an object that IS registered: does its
 * own `enable` block let the destination answer at all? An entry whose
 * object this layer cannot find is therefore SERVED, not pruned — the
 * `requiresObject` pin and #3770's "no declared policy ⇒ nothing to
 * enforce" both survive unchanged.
 *
 * Nor is a `type: 'object'` entry whose object this caller may not READ: the
 * console leaves that one out, from the permissions it already holds
 * (`ui/packages/app-shell/src/utils/navObjectReadGate.ts`). It cannot do the
 * same for a dashboard or a report, whose datasets it does not know, which is
 * why the dataset arm is here.
 *
 * `app` is `null` when the app should be withheld from the user entirely, and
 * a shallow copy with filtered `navigation` / `areas` otherwise — the original
 * is never mutated so cached metadata stays clean.
 *
 * Takes the **app document itself**, never the `getMetaItem` envelope
 * (#5563). Every caller hands it a document: the list path always did, and
 * the single-item read unwraps `.item` once, gates the document, and rebuilds
 * the envelope around the result. Filtering an envelope would be a silent
 * no-op (its `.navigation` is undefined), bypassing BOTH
 * `requiredPermissions` and the ADR-0057 D10 `requiresService` gate — which
 * is why this used to sniff the shape. There is one shape now.
 *
 * ## Why the caller needs the reason
 *
 * The gate collapses three different refusals into one `null`, and for
 * the LIST route that is exactly right — every one of them means "not in
 * your list". The by-name route is where they stop being the same answer
 * (#8013).
 *
 * `GET /meta/app/<name>` answered a 404-equivalent for all three, so an
 * app the session may never use and an app that does not exist were
 * BYTE-IDENTICAL on the wire. The console has nothing to branch on, so it
 * renders its only copy for an absent app — "it may still be publishing" —
 * over a permanent authorization denial. Measured cost (objectui#4252): two
 * acceptance-test batches spent chasing a "platform defect" that was a
 * missing permission-set binding.
 *
 * ## Only ONE of the three converts, and that is the whole design
 *
 * The maintainer ruling (2026-08-12) licenses an explicit denial for
 * `permission` alone. The other two keep answering absence, for reasons
 * that are not stylistic:
 *
 *  - `unpublished` — ADR-0045 §3 says an unpublished app is *externally
 *    unobservable*, not merely unlisted. A 403 confirms existence, which is
 *    precisely what that contract withholds; `meta-app-publish-gate.test.ts`
 *    has pinned the 404-over-403 choice since #4829 and it stands.
 *  - `service` — an absent optional kernel service (ADR-0057 D10) is a
 *    deployment fact about the platform, not a statement about this caller.
 *    Nothing is denied TO the session, so there is no denial to report.
 *
 * That partition is the security boundary of #8013, and it cuts one way
 * only: a denial for `permission` makes an app the caller may not use
 * observable BY NAME, which the ruling accepts because a by-name probe
 * already implies the name. Widening it to a name that resolves to nothing
 * would make every app name on the platform enumerable — a different and
 * unruled change. Hence `withheld` is set from the branch that fired, never
 * inferred from `app == null` at the call site.
 *
 * Ordering is load-bearing for the same reason: `unpublished` is judged
 * FIRST, so an app that is both unpublished and permission-gated reports
 * `unpublished` and stays absent. ADR-0045 §3 wins over the disclosure.
 */
export function filterAppForUserWithReason(
    item: any,
    sysPerms: Set<string>,
    serviceGate?: (name: string) => boolean,
    servabilityGate?: NavServabilityGate,
    docAudienceGate?: NavDocAudienceGate,
    datasetAdmissionGate?: NavDatasetAdmissionGate,
): { app: any | null; withheld?: 'unpublished' | 'permission' | 'service' } {
    if (!item || typeof item !== 'object') return { app: item };
    // ADR-0045 §3 (as revised 2026-08, #4829) — the publish gate. An
    // UNPUBLISHED app is externally unobservable, not merely unlisted: only
    // builders (studio/setup access) receive it at all, for direct-URL
    // preview. THIS is the visibility gate; the launcher's client-side
    // filtering is a listing courtesy.
    //
    // ⛔ It judges `_unpublished`, the machine-managed key, and NOT `hidden`.
    // `hidden` is navigation presentation — "not in the App Switcher, reach
    // it from the avatar menu" — and reading it here made those two
    // contracts one boolean. #4829 measured the cost: `account`, the
    // platform's own personal-settings app, is authored `hidden: true` for
    // exactly the reason its spec docblock gives, so this branch erased it
    // from `GET /meta/app` for every user without builder access — password,
    // avatar, sessions, inbox all 404 — while any admin saw a healthy
    // system. A hidden app is fully routable and permission-checked here;
    // only `_unpublished` withholds it.
    if (item._unpublished === true && !sysPerms.has('studio.access') && !sysPerms.has('setup.access')) {
        return { app: null, withheld: 'unpublished' };
    }
    // [#22639] THE audience predicate — the one every carrier of the key asks.
    if (!holdsRequiredPermissions(item.requiredPermissions, sysPerms)) {
        return { app: null, withheld: 'permission' };
    }
    // ADR-0057 D10 — capability gate: hide when the named kernel service is
    // absent. Fail-open when the gate can't be probed (serviceGate undefined).
    if (typeof item.requiresService === 'string' && serviceGate && serviceGate(item.requiresService) === false) {
        return { app: null, withheld: 'service' };
    }
    const nav = Array.isArray(item.navigation) ? item.navigation : null;
    const areas = Array.isArray(item.areas) ? item.areas : null;
    if (!nav && !areas) return { app: item };

    const filterNav = (entries: any[]): any[] => {
        const out: any[] = [];
        for (const e of entries) {
            if (!e || typeof e !== 'object') continue;
            if (!holdsRequiredPermissions(e.requiredPermissions, sysPerms)) continue;
            if (typeof e.requiresService === 'string' && serviceGate && serviceGate(e.requiresService) === false) continue;
            // [#19790] DOCS AUDIENCE — the rule `DocNavItemSchema` declares
            // and, until this arm, only a renderer honoured: a `doc` entry
            // naming a doc the caller may not read, or a book with no page
            // they may read, is not served. Left in the body, the entry's
            // label and its book / doc names reached every member of the
            // app however the book was gated, and reading the JSON
            // defeated whatever the shell pruned (the #4722 lesson again).
            //
            // The verdict is the docs reads' own — `docAudienceGate` is one
            // `DocsAudience` built by the caller, the same resolution
            // `/meta/doc` and `/meta/book/:name/tree` answer from — and the
            // arm FAILS CLOSED where its neighbours fail open: no gate, no
            // `doc` entry. Like every entry-level arm here it is a bare
            // `continue` with no reason attached; `withheld` reports only
            // why a whole APP was withheld, and an app this arm empties is
            // still served, exactly as one emptied by `requiredPermissions`.
            if (e.type === 'doc' && (!docAudienceGate || !docAudienceGate(e))) continue;
            // [#42700] DATASET ADMISSION — a dashboard or a named report this
            // caller is refused every dataset of (`./meta-app-nav-dataset-admission.ts`).
            if (datasetAdmissionGate && !datasetAdmissionGate(e)) continue;
            // [#7912] SERVABILITY — the gate this filter had no vocabulary
            // for. A `type: 'object'` entry names its destination in
            // `objectName`; the object's own `enable` block decides whether
            // a `list` can be answered there, and that decision takes no
            // user, no permissions and no context. So an entry whose
            // destination is API-disabled (404 `OBJECT_API_DISABLED`) or
            // whose whitelist omits `list` (405
            // `OBJECT_API_METHOD_NOT_ALLOWED`) is dead for EVERY persona,
            // platform admin included — which is why no combination of
            // `requiredPermissions` on the entry could ever prune it
            // (#7544 shipped exactly that combination for a year).
            //
            // The verdict comes from the same derivation the data route
            // enforces (`apiExposureDenialReason`, #3391), reached through
            // the gate the caller built — never a second reading of
            // `enable` here.
            if (servabilityGate && e.type === 'object' && typeof e.objectName === 'string') {
                const appName = typeof item.name === 'string' ? item.name : '(unnamed)';
                if (servabilityGate(e.objectName, e, appName) === false) continue;
            }
            // [#7380] A `group` is judged on what SURVIVES, never on how it
            // got there. Both childless shapes render the same dead sidebar
            // label, so both are dropped:
            //   - BECAME empty — authored with children, all gated away;
            //   - STARTED empty — authored `children: []`.
            // The old guard (`children.length > 0`) sent the second shape
            // down the else branch, which never reaches the drop rule, so a
            // declared-empty group shipped as a bare label the docblock
            // above already promised it would not. That shape is not a
            // corner case: `setup.app.ts` is authored entirely out of it —
            // nine `children: []` contribution slots (ADR-0029 D7) that
            // `Registry.applyNavContributions` fills on read, BEFORE this
            // filter runs. So a slot a capability plugin filled arrives here
            // with children and survives; a slot left empty because its
            // capability is disabled arrives `[]` and is now dropped, which
            // is exactly the "a disabled capability contributes nothing and
            // its slot stays empty" case `setup.app.ts` documents.
            //
            // The rule is `type === 'group'` ONLY, and stays that way. The
            // union nests on two branches (`NAV_VARIANTS_ACCEPTING_CHILDREN`
            // = `object` | `group`), and an `object` entry is its own
            // navigation target — `{ type: 'object', objectName: 'lead',
            // children: [] }` is a live link to the lead list, not a label,
            // so emptiness says nothing about whether to serve it. A group
            // cannot be a target: `GroupNavItemSchema` is a `strictObject`
            // over the base keys plus `expanded`/`children` and declares no
            // `objectName` / `pageName` / `componentRef` / `url` — it
            // REJECTS them — and its docblock reads "Does not perform
            // navigation itself." Measured against that before the change
            // (#7380): 41 `type: 'group'` entries across the shipped apps
            // (`account`, `setup`, `studio`), the examples (`app-crm`,
            // `app-showcase`, `app-todo`) and the spec's nav type-assertion
            // fixtures. 16 are childless — the 9 `setup` slots and 7 spec
            // fixtures; the three example apps have none — and ZERO of the
            // 41 carry `objectName` / `pageName` / `componentRef` / `url` or
            // any other target. So the drop is unconditional: there is no
            // standalone childless-group shape in the tree to spare.
            //
            // A group with NO `children` key is covered by the same rule for
            // the same reason — same dead label. It is unreachable through
            // the spec (`children` is required on both the input and output
            // group branches; `app.nav-type-assertions.ts` pins that with a
            // `@ts-expect-error`), but this filter reads untyped documents
            // off the metadata store, so leaving it out would just reopen
            // the bypass one keyword over.
            if (Array.isArray(e.children)) {
                const kids = filterNav(e.children);
                if (e.type === 'group' && kids.length === 0) continue;
                out.push({ ...e, children: kids });
            } else {
                if (e.type === 'group') continue;
                out.push(e);
            }
        }
        return out;
    };

    // [#4722] `areas[]` carries no gate of its own — the area-level `visible`
    // / `requiredPermissions` keys were retired in 17.0.0 (#4651, ADR-0049)
    // and are NOT revived here. What is enforced is the gate on the items
    // INSIDE an area, through the very same `filterNav` the top-level tree
    // uses, so the two trees can never disagree about what a key means.
    //
    // Collapse rule: an area whose authored tree is emptied BY the gate is
    // dropped (a bare area label with nothing reachable under it is not a
    // useful response), while an area authored `navigation: []` is passed
    // through untouched — filtering reports what the caller may not see, it
    // does not tidy the metadata.
    //
    // [#7380] That second half is where an area and a `group` now DIVERGE,
    // deliberately: `filterNav` drops a childless group however it got that
    // way, an area authored empty still ships. The reason is what the two
    // shapes are. A group is a sidebar label and nothing else, so childless
    // it renders dead — and the shipped `setup` app authors nine of them as
    // contribution SLOTS, which makes "declared empty" the normal steady
    // state of an unfilled one rather than an authoring slip. An area is a
    // top-level workspace the shell can select and route to on its own; an
    // author who ships `navigation: []` has declared an area that is not
    // populated yet, and this filter is not the layer that judges that.
    // What is NOT divergent is the walk: an area whose entries are all
    // childless groups empties through the very same `filterNav` and is
    // dropped by the rule above — one implementation, as everywhere else.
    const filterAreas = (list: any[]): any[] => {
        const out: any[] = [];
        for (const a of list) {
            if (!a || typeof a !== 'object') continue;
            const anav = Array.isArray(a.navigation) ? a.navigation : null;
            if (!anav || anav.length === 0) { out.push(a); continue; }
            const kids = filterNav(anav);
            if (kids.length === 0) continue;
            out.push({ ...a, navigation: kids });
        }
        return out;
    };

    return {
        app: {
            ...item,
            ...(nav ? { navigation: filterNav(nav) } : {}),
            ...(areas ? { areas: filterAreas(areas) } : {}),
        },
    };
}

/**
 * Filter an `App` metadata item by the current user's `systemPermissions` —
 * {@link filterAppForUserWithReason} without the reason. `null` when the app
 * is withheld from the user entirely.
 */
export function filterAppForUser(
    item: any,
    sysPerms: Set<string>,
    serviceGate?: (name: string) => boolean,
    servabilityGate?: NavServabilityGate,
    docAudienceGate?: NavDocAudienceGate,
    datasetAdmissionGate?: NavDatasetAdmissionGate,
): any | null {
    return filterAppForUserWithReason(item, sysPerms, serviceGate, servabilityGate, docAudienceGate, datasetAdmissionGate).app;
}

/**
 * ADR-0057 D10 (dashboards): strip dashboard widgets whose `requiresService`
 * capability gate names a kernel service that isn't registered — the same
 * "server is the authoritative visibility gate" rule already applied to app
 * nav entries (see {@link filterAppForUser}). Without this, a widget bound to
 * an optional service renders a dead tile in deployments where the service is
 * off (e.g. the Organizations KPI under multi-tenant `org-scoping`, which is
 * absent in a single-tenant runtime while its nav entry is correctly hidden).
 *
 * Fail-open when the gate can't be probed (serviceGate undefined). Never
 * mutates the original — returns a shallow copy only when a widget is dropped.
 *
 * Takes the **dashboard document**, never the `getMetaItem` envelope — see
 * {@link filterAppForUser} for why that distinction stopped being a runtime
 * question in #5563.
 */
export function filterDashboardForUser(item: any, serviceGate?: (name: string) => boolean): any {
    if (!item || typeof item !== 'object' || !serviceGate) return item;
    if (!Array.isArray(item.widgets)) return item;
    const widgets = item.widgets.filter(
        (w: any) => !(w && typeof w.requiresService === 'string' && serviceGate(w.requiresService) === false),
    );
    return widgets.length === item.widgets.length ? item : { ...item, widgets };
}

// ── The per-request gate inputs ───────────────────────────────────────────────

/**
 * Probe which `requiresService` capability gates referenced anywhere in
 * `items` are actually registered in the runtime kernel. Returns `null`
 * when the kernel can't be probed (`probe` is `null`) — callers then SKIP
 * service gating (fail-open, matching the prior "send everything, let the
 * client hide" behaviour). ADR-0057 addendum D10.
 *
 * `items` are metadata **documents** (#5563) — the single-item route
 * unwraps the envelope before probing, exactly as it does before gating.
 */
export async function resolveRegisteredServices(
    probe: ((name: string) => Promise<boolean>) | null,
    items: any[],
): Promise<Set<string> | null> {
    if (!probe) return null;
    const wanted = new Set<string>();
    const walk = (e: any): void => {
        if (!e || typeof e !== 'object') return;
        if (typeof e.requiresService === 'string') wanted.add(e.requiresService);
        // [#4722] EVERY child list, not the first one that happens to be an
        // array. An app may carry `navigation` AND `areas` at once, and now
        // that `filterAppForUser` gates the trees under `areas[]` too, a
        // service named only in there must be probed — an unprobed name is
        // absent from `registered`, and the gate would read that as "service
        // missing" and strip a live entry. Fail-closed by omission is still
        // wrong; the probe set must cover exactly what the gate walks.
        for (const key of ['navigation', 'areas', 'children', 'widgets'] as const) {
            const kids = (e as any)[key];
            if (Array.isArray(kids)) for (const k of kids) walk(k);
        }
    };
    for (const it of items) walk(it);
    if (wanted.size === 0) return new Set();
    const registered = new Set<string>();
    for (const name of wanted) { if (await probe(name)) registered.add(name); }
    return registered;
}

/**
 * [#7912] Build the nav-servability gate for one request: which objects can
 * actually answer a `list` on the external REST surface.
 *
 * ## Shape, and why it mirrors `resolveRegisteredServices`
 *
 * Same contract as the ADR-0057 D10 service gate one function up: resolve the
 * facts ONCE per request, hand `filterAppForUser` a closure, and return
 * `null` when the facts cannot be established so the caller skips the gate
 * entirely. Nav filtering already runs over a whole app list; re-reading
 * object metadata per entry would turn one read into dozens.
 *
 * ## Fail-open, in three distinct cases — each deliberate
 *
 *  1. **Metadata unreadable** — `loadObjectItems` answers `[]` and logs.
 *     This function then answers `null` (no gate), so nothing is pruned. The
 *     alternative fails CLOSED during every cold start, emptying the
 *     sidebar of a healthy deployment; #3545 already settled that trade for
 *     the data-route twin and the same reasoning binds harder here, where
 *     the consequence is a user staring at an app with no navigation.
 *  2. **Object not in metadata** — served. There is no declared exposure
 *     policy to enforce (#3770), and "is this object registered at all?" is
 *     `requiresObject`'s question, which this layer deliberately does not
 *     answer (see {@link filterAppForUser}).
 *  3. **No `enable` block** — served, by `apiExposureDenialReason`'s own
 *     default-open contract. An object that declares nothing restricts
 *     nothing.
 *
 * Only case (3)'s opposite — a declared `enable` that refuses `list` — ever
 * prunes.
 *
 * ## The prune is LOGGED, never silent
 *
 * The maintainer ruling of 2026-08-12 makes the author-visible diagnostic a
 * mandatory companion, not an optional one: "a prune the author cannot see
 * is the same failure one layer over — no silent dead rows, and no silent
 * repairs." The authoring-time half of that is
 * `validate-nav-object-servability` in `@objectstack/lint`, which refuses
 * the stack at `os validate` / `os build` / `os lint` before it can ever be
 * served. This log is the serving-side half, for an entry that reached a
 * running deployment anyway (a `sys_metadata` overlay row, or a stack built
 * before the lint existed): it names the app, the entry id, the object AND
 * the condition, so the pruned row is discoverable from the server log
 * rather than being an unexplained gap in a menu.
 *
 * One line per `app|entry|object|reason` per `navPruneLogged` set — a console
 * session re-fetches `/meta/app` on every navigation, and an unthrottled log
 * would bury the first occurrence under thousands of repeats.
 */
export async function resolveNavServability(
    sources: MetaReadGateListSource & Pick<MetaItemReadGateSources, 'navPruneLogged'>,
): Promise<NavServabilityGate | null> {
    const items = await loadObjectItems(sources);
    // Case (1): nothing to judge with. `loadObjectItems` has already logged
    // a THROWN read; a legitimately empty registry is silent and equally
    // ungated, which is correct — an empty registry declares no policy.
    if (items.length === 0) return null;
    const enableByName = new Map<string, any>();
    for (const o of items) {
        if (o && typeof o.name === 'string') enableByName.set(o.name, o.enable);
    }
    return (objectName: string, entry: any, appName: string): boolean => {
        // Case (2): unknown object → no declared policy to enforce here.
        if (!enableByName.has(objectName)) return true;
        const reason = apiExposureDenialReason(enableByName.get(objectName), 'list');
        if (!reason) return true;
        const entryId = (entry && (entry.id ?? entry.label)) ?? '(unnamed)';
        const key = `${appName}|${entryId}|${objectName}|${reason}`;
        if (!sources.navPruneLogged.has(key)) {
            sources.navPruneLogged.add(key);
            // [#7912] The serving-side half of the prune diagnostic — the tracker
            // id lives here, never in the logged text an operator reads.
            logWarn(
                `[REST] nav entry '${entryId}' pruned from app '${appName}': its destination ` +
                    `object '${objectName}' cannot serve a list — ` +
                    (reason === 'api-disabled'
                        ? `\`enable.apiEnabled: false\` (the list answers 404 OBJECT_API_DISABLED for every user).`
                        : `\`enable.apiMethods\` does not grant \`list\` (the list answers 405 ` +
                          `OBJECT_API_METHOD_NOT_ALLOWED for every user).`) +
                    ` Remove the entry, or expose the object — \`os validate\` refuses this stack ` +
                    `(nav-object-unservable).`,
            );
        }
        return false;
    };
}

/**
 * [#19790] Build the docs-audience nav gate for one request: may THIS
 * caller read what a `type: 'doc'` nav entry opens (ADR-0046 §6.7, the rule
 * `DocNavItemSchema` declares).
 *
 * ## One resolution, not a second one
 *
 * Every verdict comes from the {@link DocsAudience} that `/meta/doc`,
 * `/meta/doc/:name` and `/meta/book/:name/tree` answer from, built over the
 * same env-wide books the doc reads use and a doc corpus read the way
 * `/meta/doc/:name` reads it. Per entry shape:
 *
 *  - **`doc` alone** — served iff the effective audience of the doc the
 *    entry opens admits the caller: the reader's `address` verdict on the
 *    name (`resolveDocAudienceReader`), the doc the bare address
 *    `/meta/doc/:name` serves, judged as that read judges it.
 *  - **`book` alone** — the book the name names (a declared book, else the
 *    implicit per-package book, §6.4 — the tree read's own lookup) must
 *    admit the caller by its own audience (the tree read's 401/403), and at
 *    least one of its PAGES must be readable: a doc the book claims
 *    (`resolveBookClaimedDocs`, the names the spec's one claim pass claims)
 *    whose doc, as the book resolved it, admits the caller by its identity
 *    ({@link readablePlacedDoc}). Not "any entry of the
 *    tree": `resolveBookTree` appends every doc the book does NOT claim as
 *    a synthetic *Uncategorized* group, so over an env-wide corpus nearly
 *    every book's tree holds some readable doc, and the rule would never
 *    fire. The spec calls those orphans "not an authored membership
 *    claim"; external `href` links are not pages either.
 *  - **`book` + `doc`** — served iff BOTH hold: the book's own audience
 *    admits the caller AND the doc is readable. A doc can be readable while
 *    the book is not (its effective audience is the UNION over every book
 *    claiming it, `docAudienceAllows`), but the entry opens that page in
 *    that book's context, whose tree read answers 401/403 — and the entry
 *    itself names the gated book. So it is dropped; it does not fall back
 *    to the page alone.
 *  - **neither** — dropped. The spec refuses the shape; this filter reads
 *    untyped stored documents, and an entry with no target has nothing a
 *    caller could read.
 *
 * Existence is `docs/nav-target`'s question, answered at `os build`, and
 * this gate asks only the resolver's. So a `doc` naming a doc absent from
 * the corpus is SERVED — the resolver's own default for a doc it has no
 * entry for is `org` (`docAudienceAllows`), so an authenticated caller may
 * read it, and there is no gated audience behind a name that resolves to
 * nothing. A `book` naming no declared book is judged as the implicit book
 * of a package by that name — what the tree read serves for it — so when no
 * doc resolves into it, it has no readable page and is NOT served: "no
 * readable page" is the book rule's own wording.
 *
 * ## Fails CLOSED, and says so
 *
 * The arm this feeds treats an absent gate as "drop every `doc` entry", and
 * so does this builder when a read it needs THROWS: the books read (an
 * empty list there reads as "no gated book anywhere") or the doc corpus
 * read (an empty corpus reads every doc as unclaimed, i.e. `org`). Either
 * empty would serve a `{ permissionSet }`-gated entry to every member, so
 * here a thrown read drops the `doc` entries of this one response and logs
 * the fault — the rest of the navigation is served. The doc reads close
 * the same two faults by handing them to their caller instead
 * ({@link fetchAudienceBooks}): each serves one doc or one doc list, so
 * there is no rest to serve. Unresolvable permission-set HOLDINGS
 * already deny inside {@link resolveAudienceCaller} (ADR-0049).
 *
 * ## Cost, per `/meta/app` request (measured by this card's tests)
 *
 * Nothing, when no app in `apps` carries a `doc` entry: a walk over the nav
 * trees, and no read at all. Otherwise, ONCE per request whatever the app
 * count — the same shape as {@link resolveNavServability}:
 *
 *  - one `book` list read;
 *  - one permission-set resolution, only when some book is set-gated
 *    (the execution context itself is memoised per request);
 *  - one `doc` list read, only when the fast path does not decide (a
 *    set-gated book exists) or some entry is `book` alone (its page count
 *    needs the corpus);
 *  - off the fast path, one `resolveDocAudienceReader` pass (a
 *    `resolveBookTree` per book over the whole corpus) shared by every entry.
 *
 * Per entry: a `doc` is a lookup per doc of its name; a `book` alone is one
 * `resolveBookPlacement` of that book over the corpus (every doc visited
 * once per group rule) plus one lookup per doc of each claimed page. ⛔ No cache — nothing outlives the request.
 */
export async function resolveNavDocAudience(
    sources: MetaReadGateAudienceSources & MetaReadGateListSource,
    apps: readonly any[],
): Promise<NavDocAudienceGate | undefined> {
    const entries = docNavEntries(apps);
    // Nothing to judge — and the arm drops a `doc` entry this walk missed,
    // so a walk that ever falls behind `filterNav` fails closed, not open.
    if (entries.length === 0) return undefined;

    const failClosed = (what: string, fault: unknown): NavDocAudienceGate => {
        logWarn(
            `[REST] app-nav docs-audience gate: the ${what} read failed — failing CLOSED: every ` +
                "`type: 'doc'` navigation entry is left out of this response, because whether the " +
                'caller may read what it names could not be established. The rest of the navigation ' +
                'is served.',
            (fault as Error)?.message ?? fault,
        );
        return () => false;
    };

    const books = await readAudienceBooks(sources);
    if ('fault' in books) return failClosed('book', books.fault);
    const audience = await resolveDocsAudience(sources, books.items);

    const bookAlone = (e: any): boolean =>
        navTarget(e.book) !== undefined && navTarget(e.doc) === undefined;
    let corpus: ResolverDoc[] = [];
    if (!audience.allReadable || entries.some(bookAlone)) {
        const read = await readDocCorpus(sources);
        if ('fault' in read) return failClosed('doc', read.fault);
        corpus = read.items;
    }
    // Built ONCE for every entry of every app in this response.
    const canRead = audience.docReader(corpus);

    return (entry: any): boolean => {
        const bookName = navTarget(entry?.book);
        const docName = navTarget(entry?.doc);
        if (bookName === undefined && docName === undefined) return false;
        if (bookName !== undefined) {
            const book = audience.bookNamed(bookName);
            if (!audience.admitsBook(book)) return false;
            if (docName === undefined) return audience.readablePages(book, corpus, canRead).length > 0;
        }
        // The entry opens the doc at the address its name alone names.
        return docName !== undefined && canRead.address(docName);
    };
}

/** A `doc` nav entry's `book` / `doc` target, when it names one. */
export function navTarget(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Every `type: 'doc'` entry in these apps, in every tree `filterNav` walks —
 * top-level `navigation`, `areas[].navigation`, and `children` at any depth.
 */
export function docNavEntries(apps: readonly any[]): any[] {
    const found: any[] = [];
    const walk = (entries: unknown): void => {
        if (!Array.isArray(entries)) return;
        for (const e of entries) {
            if (!e || typeof e !== 'object') continue;
            if (e.type === 'doc') found.push(e);
            walk(e.children);
        }
    };
    for (const app of apps) {
        if (!app || typeof app !== 'object') continue;
        walk(app.navigation);
        if (Array.isArray(app.areas)) {
            for (const area of app.areas) {
                if (area && typeof area === 'object') walk(area.navigation);
            }
        }
    }
    return found;
}

// ── THE gate ──────────────────────────────────────────────────────────────────

/**
 * [#41946] Which kind of gate refused a signed-in caller a book or a doc, so
 * the refusal names the remedy that applies: a `{ permissionSet }` audience is
 * lifted by being granted that set, a `{ systemPermission }` one by holding
 * the capability — which any of several sets may grant, so naming "a
 * permission set" sends the reader after the wrong thing. `either` is a gate
 * neither kind alone explains (a doc both kinds claim, or an audience shape
 * this server does not know). Like the permission-set text, no refusal names
 * the set or the capability itself.
 */
type DocsGateKind = 'permission-set' | 'capability' | 'either';

/** [#45077] Each gate kind's sentence, a key of the operation catalog (`operation-message.ts`). */
const DOCS_HOLDER_MESSAGE_KEYS = {
    'permission-set': 'docs_permission_set_required',
    capability: 'docs_capability_required',
    either: 'docs_permission_set_or_capability_required',
} as const satisfies Record<DocsGateKind, string>;

type DocsRefusalMessageKey = 'docs_sign_in_required' | (typeof DOCS_HOLDER_MESSAGE_KEYS)[DocsGateKind];

/**
 * THE ADR-0046 §6.7 refusal of a book, its tree or a doc: `401` to an anonymous
 * caller, `403` naming the gate's kind otherwise, worded by {@link refusalMessage}.
 */
async function docsAudienceRefusal(
    sources: MetaReadGateAudienceSources,
    caller: AudienceCaller,
    kind: DocsGateKind,
): Promise<Extract<MetaItemReadRefusal, { reason: 'docs-audience' }>> {
    const ctx = await sources.resolveCaller();
    return caller.authenticated
        ? {
            reason: 'docs-audience', status: 403, code: 'PERMISSION_DENIED',
            message: await refusalMessage(sources, ctx, DOCS_HOLDER_MESSAGE_KEYS[kind]),
        }
        : {
            reason: 'docs-audience', status: 401, code: 'UNAUTHENTICATED',
            message: await refusalMessage(sources, ctx, 'docs_sign_in_required'),
        };
}

/** [#41946] The gate kind of ONE book's own audience — what refused its reader on the book door and the tree. */
function bookGateKind(book: unknown): DocsGateKind {
    if (anyPermissionSetAudience([book])) return 'permission-set';
    if (anySystemPermissionAudience([book])) return 'capability';
    return 'either';
}

/**
 * [#41946] The gate kind that refused `caller` the doc `identity`, asked of
 * THE resolver ({@link resolveDocAudienceReader}) — ⛔ no second one: were the
 * caller to hold every capability these books gate on, would the doc open?
 * Every permission set? Exactly one of the two opening it names that kind;
 * both (a set-gated and a capability-gated claim, either one enough) or
 * neither: `either`. Asked only on a refusal, so the read path pays nothing.
 */
async function docGateKind(
    books: readonly any[],
    corpus: ResolverDoc[],
    caller: AudienceCaller,
    identity: Parameters<DocAudienceReader['doc']>[0],
): Promise<DocsGateKind> {
    const setGated = anyPermissionSetAudience(books);
    const capabilityGated = anySystemPermissionAudience(books);
    if (setGated !== capabilityGated) return setGated ? 'permission-set' : 'capability';
    if (!setGated) return 'either';
    const { resolveDocAudienceReader } = await import('@objectstack/spec/system');
    const tokens = (key: 'permissionSet' | 'systemPermission'): string[] => books
        .map((b) => (b && typeof b === 'object' && b.audience && typeof b.audience === 'object' ? b.audience[key] : undefined))
        .filter((t): t is string => typeof t === 'string');
    const opensWith = (who: AudienceCaller): boolean => resolveDocAudienceReader(books as any, corpus, who).doc(identity);
    const byCapability = opensWith({
        ...caller, systemPermissions: [...(caller.systemPermissions ?? []), ...tokens('systemPermission')],
    });
    const bySet = opensWith({ ...caller, permissionSets: [...(caller.permissionSets ?? []), ...tokens('permissionSet')] });
    return byCapability === bySet ? 'either' : byCapability ? 'capability' : 'permission-set';
}

/**
 * [#20156 · #20193] THE read gate of one `/meta/:type/:name` document, for the
 * plain read and every door beside it, on both transports.
 *
 * ## Why one spelling
 *
 * The plain read ran these gates inline, and the doors that serve the same
 * document — the layered view (`/layers` and the deprecated `?layers=`),
 * `/published`, `/history`, `/audit`, `/diff` — ran none of them. So a
 * member the plain read refuses `403` read a `{ permissionSet }`-gated doc's
 * body from three of those doors, an anonymous caller read any doc or book
 * through `?layers=true`, and an app's `requiredPermissions` entries reached
 * every member. The by-name app route's own rule — it "must not serve a nav
 * entry the list route prunes, or reading the single-app JSON defeats the
 * filter" — held for one door out of seven. Each door asks THIS function, so a
 * gate added here reaches all of them, and the census in
 * `meta-alternate-door-read-gates.test.ts` — its door list read off the
 * route table — fails a door that does not ask.
 *
 * [#20193] And the SECOND TRANSPORT asks it too. The runtime dispatcher's
 * `/meta` item read and its `/published` twin — the only answer on a host
 * that mounts just the `${prefix}/*` catch-all — ran no gate at all;
 * `meta-item-read-gate-parity.test.ts` in `@objectstack/runtime` drives the
 * same fixtures through both transports and holds the answers equal.
 *
 * ## The gates, per type (unchanged from the plain read they came out of)
 *
 *  - `app` — {@link filterAppForUserWithReason}, for an authenticated
 *    caller. `permission` → `403 PERMISSION_DENIED` (#8013, the one
 *    withheld reason the ruling lets report itself); `unpublished` and
 *    `service` → the absence answer (ADR-0045 §3: an unpublished app is
 *    externally unobservable). [#7912] The servability gate, [#19790] the
 *    docs-audience entry arm and [#42700] the dataset entry arm ride along.
 *    [ruling 5856774816] Under `app: 'author-exempt'` — the layered view,
 *    `/diff` and [#20290] the plain read's `?state=draft` — a caller who
 *    may write the app is served it as stored, unpruned, and every other
 *    caller the pruned app; an app the plain read
 *    refuses WHOLE is refused either way. See `MetaReadGatePolicy.app`.
 *  - `dashboard` — [#22639] its own `requiredPermissions`, through
 *    {@link holdsRequiredPermissions}: a caller who does not hold every
 *    capability it names is refused it WHOLE, `403 PERMISSION_DENIED` — the
 *    app arm's whole refusal, on every door and to an author as to anyone. A
 *    per-CALLER gate, so it runs under both `arms`. Then ADR-0057 D10
 *    {@link filterDashboardForUser}, a per-DEPLOYMENT gate (which optional
 *    services are registered), never per-caller, so `arms: 'per-caller'`
 *    skips it.
 *  - `view` — [#22639] the list view audience, {@link filterViewForUser}: ONE
 *    view the caller does not hold is refused whole, `403 PERMISSION_DENIED`,
 *    on every door and to an author as to anyone; a view CONTAINER is served
 *    minus the `list` / `listViews` entries the caller does not hold, and under
 *    `app: 'author-exempt'` a caller who may write it reads it stored, whole —
 *    the app arm's two rules, carried over (see `MetaReadGatePolicy.app`).
 *  - `object` — [#22639] an object's own `listViews` entries the caller does
 *    not hold are pruned ({@link filterObjectListViewsForUser}), on every door,
 *    for every caller ADR-0106 D4 does not exempt (`isObjectSchemaMaskExempt`):
 *    whoever may write a schema reads all of it — the caller property the
 *    object mask already honours on every door, for the reason
 *    `isObjectSchemaMaskExempt` records: a read PUT back verbatim must not
 *    silently delete what was withheld. The field mask itself is NOT here
 *    (below).
 *  - `book` — ADR-0046 §6.7, the book's own audience.
 *  - `doc` — ADR-0046 §6.7, the EFFECTIVE audience (union over the books
 *    that claim it, unclaimed → `org`). [#20129] Both gate inputs fail
 *    CLOSED by throwing: a book-read fault throws in
 *    {@link fetchAudienceBooks}, a corpus-read fault below — read as `[]`
 *    it made the doc unclaimed, i.e. `org`, and served it to every member.
 *    Refused `401 UNAUTHENTICATED` anonymous, `403 PERMISSION_DENIED`
 *    otherwise; holdings that cannot be resolved deny (ADR-0049).
 *  - `skill` — [#40942] served without its `instructions` to a caller
 *    {@link mayReadSkillInstructions} does not admit; never refused.
 *  - `package` — each item inside it as this gate serves that item, and no
 *    credential to anyone ({@link createPackageAnswer}); never refused.
 *
 * One audience resolution, the docs reads' own ({@link resolveDocsAudience}),
 * for every door — ⛔ no second resolver. NOT here: the ADR-0106 object mask,
 * which each exit already threads as a posture resolved before its fetch
 * (D2/D3's `fetch → mask → send`), and which the doors apply too.
 *
 * ## Shape
 *
 * `metaType` is the SINGULAR type (`/meta/books/:name` is the canonical plural
 * spelling, Prime Directive #3 — the caller folds it once, at its boundary).
 * Returns a judge for this request, and resolves each type's inputs ONCE,
 * on the first document judged — the layered view judges three, `/diff`
 * up to three, and they share one books read, one corpus read, one
 * holdings resolution. `documents` is every document the answer may judge,
 * so the app arm's nav probes see all of them at once. `null`/`undefined`
 * is served as given: absence is each door's own answer. A gate input that
 * cannot be read REJECTS the judge: the transport answers that fault, ⛔
 * never the document.
 */
export function createMetaItemReadGate(
    sources: MetaItemReadGateSources,
    metaType: string,
    // [#30126 row 12] Read by no gate since the refusals stopped naming the
    // item; kept so both transports' calls stay as they are.
    _name: string,
    documents: readonly any[],
    policy: MetaReadGatePolicy,
): (document: any) => Promise<MetaItemReadVerdict> {
    const serve = (document: any): MetaItemReadVerdict => ({ kind: 'serve', document });
    const refuse = (refusal: MetaItemReadRefusal): MetaItemReadVerdict => ({ kind: 'refuse', refusal });

    if (metaType === 'app') {
        type AppGateInputs = {
            /** [#30126 row 12] The caller, kept for the refusal's locale. */
            ctx: MetaReadGateCaller;
            sysPerms: Set<string>;
            serviceGate?: (n: string) => boolean;
            servabilityGate?: NavServabilityGate;
            docAudienceGate?: NavDocAudienceGate;
            datasetAdmissionGate?: NavDatasetAdmissionGate;
            /** [ruling 5856774816] Serve the stored app unpruned — see `MetaReadGatePolicy.app`. */
            authorExempt: boolean;
        };
        let inputs: Promise<AppGateInputs | null> | undefined;
        const resolveInputs = (): Promise<AppGateInputs | null> => (inputs ??= (async () => {
            const ctx = await sources.resolveCaller();
            const sysPerms = callerSystemPermissions(ctx);
            if (!ctx || !sysPerms) return null;
            let serviceGate: ((n: string) => boolean) | undefined;
            let servabilityGate: NavServabilityGate | undefined;
            if (policy.arms === 'all') {
                const registered = await resolveRegisteredServices(sources.serviceProbe(ctx), [...documents]);
                serviceGate = registered ? (n: string) => registered.has(n) : undefined;
                // [#7912] Same gate as the list route — the by-name route
                // must not serve a nav entry the list route prunes, or
                // reading the single-app JSON defeats the filter (the
                // #4722 lesson, one gate over).
                servabilityGate = await resolveNavServability(sources) ?? undefined;
            }
            // [#20156] Ruling 5856774816: on a door that honours the author
            // exemption, a caller who may write the app reads it whole. The
            // door answers `mayWriteItem` from its own save door's admission,
            // so this is the caller's property, never the route's.
            const authorExempt = policy.app === 'author-exempt' && ctx.mayWriteItem === true;
            // [#19790] And the same docs-audience gate, for the same reason:
            // a `doc` entry the list route prunes must not come back here.
            // Not resolved for an exempt author: it only prunes ENTRIES, and
            // an exempt author is served the stored app unpruned (see below),
            // so its reads would decide nothing.
            const docAudienceGate = authorExempt
                ? undefined
                : await resolveNavDocAudience(sources, documents);
            // [#42700] Likewise the dataset arm, over the same documents.
            const datasetAdmissionGate = authorExempt
                ? undefined
                : await resolveNavDatasetAdmission(sources.navDatasetReads, ctx, documents, sources.serviceProbe(ctx));
            return { ctx, sysPerms, serviceGate, servabilityGate, docAudienceGate, datasetAdmissionGate, authorExempt };
        })());
        return async (document) => {
            if (document == null) return serve(document);
            const gateInputs = await resolveInputs();
            if (!gateInputs) return serve(document);
            const gated = filterAppForUserWithReason(
                document, gateInputs.sysPerms, gateInputs.serviceGate,
                gateInputs.servabilityGate, gateInputs.docAudienceGate, gateInputs.datasetAdmissionGate);
            if (gated.app == null) {
                // [#8013] A PERMISSION denial is reported as one —
                // everything else keeps answering absence. See
                // {@link filterAppForUserWithReason} for why only this one
                // of the three gates converts, and why the reason comes
                // from the branch that fired rather than from `null`.
                //
                // The ADR-0112 STANDARD catalog code; the console reads
                // `body.error.code` (objectui#4252 branches on exactly this
                // `code`).
                if (gated.withheld === 'permission') {
                    return refuse({
                        reason: 'app-permission', status: 403, code: 'PERMISSION_DENIED',
                        message: await refusalMessage(sources, gateInputs.ctx, 'permission_denied'),
                    });
                }
                // [#18066] The transport's own absence answer, so this arm
                // and the nothing-behind-the-name arm are byte-identical by
                // construction (ADR-0045 §3).
                return refuse({ reason: 'absent' });
            }
            // [#20156] Ruling 5856774816 — see `MetaReadGatePolicy.app`. An
            // app the plain read refuses WHOLE was refused above, author or
            // not. Otherwise an exempt author reads the STORED app (whoever
            // may save it must see all of it, or the save deletes what was
            // withheld), and every other caller the plain read's pruned app.
            return serve(gateInputs.authorExempt ? document : gated.app);
        };
    }

    // [#22639] The caller, resolved once per judge — the layered view judges
    // three documents, `/diff` up to three, against one caller.
    let callerOnce: Promise<MetaReadGateCaller | undefined> | undefined;
    const resolveCallerOnce = (): Promise<MetaReadGateCaller | undefined> => (callerOnce ??= sources.resolveCaller());

    if (metaType === 'skill') {
        // [#40942] Served whole to an author, and without `instructions` to
        // anyone else ({@link mayReadSkillInstructions}), on every door and
        // under both `arms`: a per-caller projection that refuses nothing.
        return async (document) => {
            if (document == null) return serve(document);
            return serve(mayReadSkillInstructions(await resolveCallerOnce()) ? document : withoutSkillInstructions(document));
        };
    }

    if (metaType === 'dashboard') {
        return async (document) => {
            if (document == null) return serve(document);
            const ctx = await resolveCallerOnce();
            // [#22639] The audience first — a per-CALLER gate, so it runs under
            // both `arms`: a dashboard the caller may not open is refused WHOLE
            // (its direct URL included, ruling 6095014058), the app arm's
            // whole refusal, author or not.
            const sysPerms = callerSystemPermissions(ctx);
            if (sysPerms && !holdsRequiredPermissions(document.requiredPermissions, sysPerms)) {
                return refuse(await audienceRefusal(sources, ctx));
            }
            if (policy.arms !== 'all') return serve(document);
            // ADR-0057 D10: gate dashboard widgets by `requiresService` (mirrors
            // the app-nav gate above) so the console never renders a tile bound
            // to an absent optional service. [#5881] On the DEFAULT path since
            // the plain read's cache exclusion — see the `isDashboardType`
            // comment in `RestServer`'s plain read.
            const registered = await resolveRegisteredServices(sources.serviceProbe(ctx), [document]);
            const serviceGate = registered ? (n: string) => registered.has(n) : undefined;
            return serve(serviceGate ? filterDashboardForUser(document, serviceGate) : document);
        };
    }

    if (metaType === 'view') {
        // [#22639] The list view audience — see {@link filterViewForUser}.
        return async (document) => {
            if (document == null) return serve(document);
            const ctx = await resolveCallerOnce();
            const sysPerms = callerSystemPermissions(ctx);
            if (!sysPerms) return serve(document);
            const { isAggregatedViewContainer } = await import('@objectstack/spec/ui');
            const gated = filterViewForUser(document, sysPerms, isAggregatedViewContainer);
            // ONE view the caller does not hold: refused whole, on every door,
            // author or not — the app arm's whole refusal.
            if (gated == null) return refuse(await audienceRefusal(sources, ctx));
            // A container's entries are pruned per caller; on a door that
            // honours ruling 5856774816's author exemption, a caller who may
            // write the container reads it as stored (see
            // `MetaReadGatePolicy.app`), or a save of what they loaded would
            // delete the entries withheld from them.
            const authorExempt = policy.app === 'author-exempt' && ctx?.mayWriteItem === true;
            return serve(authorExempt ? document : gated);
        };
    }

    if (metaType === 'form') {
        // [ADR-0159, card ② item 2] A `form` item's audience: the form's own
        // `requiredPermissions`. [ADR-0159 D7] Since protocol 19 the served
        // `form` read holds authored `form` items only, and no projection of
        // a `view` item, so the gate judged here is always the form's own.
        return async (document) => {
            if (document == null) return serve(document);
            const ctx = await resolveCallerOnce();
            const sysPerms = callerSystemPermissions(ctx);
            if (!sysPerms) return serve(document);
            if (!holdsRequiredPermissions((document as any).requiredPermissions, sysPerms)) {
                return refuse(await audienceRefusal(sources, ctx));
            }
            return serve(document);
        };
    }

    if (metaType === 'object') {
        // [#22639] An object's own `listViews` — see {@link filterObjectListViewsForUser}.
        return async (document) => {
            if (document == null) return serve(document);
            const ctx = await resolveCallerOnce();
            const sysPerms = callerSystemPermissions(ctx);
            // [#46075] Handler source is served to authors: the object's
            // actions go through the `action` arm's projection below.
            const sourced = mayReadSkillInstructions(ctx) ? document : withoutHandlerSources('object', document);
            // ADR-0106 D4: whoever may write a schema reads all of it — the
            // same caller property, on every door, that serves them its fields
            // unmasked; a pruned load saved back would delete the list views
            // withheld from them.
            if (!sysPerms || isObjectSchemaMaskExempt(ctx)) return serve(sourced);
            return serve(filterObjectListViewsForUser(sourced, sysPerms));
        };
    }

    if (metaType === 'action' || metaType === 'hook' || metaType === 'job' || metaType === 'flow') {
        // Handler source is served to authors, by the test a skill's
        // `instructions` use ({@link mayReadSkillInstructions}); anyone else is
        // served the action, the hook, the job or the flow without it
        // (`handler-source-read.ts`, `@objectstack/metadata-core`), on every
        // door and under both `arms`: a per-caller projection that refuses
        // nothing. Whether the caller is shown an action at all is the item
        // chain's `action` step ({@link projectMetaActionItem}), not this arm.
        return async (document) => {
            if (document == null) return serve(document);
            return serve(mayReadSkillInstructions(await resolveCallerOnce()) ? document : withoutHandlerSources(metaType, document));
        };
    }

    if (metaType === 'book') {
        // The book's own audience — holdings resolved only when THIS book
        // is set-gated, so one resolution per document judged.
        return async (document) => {
            if (document == null) return serve(document);
            const audience = await resolveDocsAudience(sources, [document]);
            return audience.admitsBook(document)
                ? serve(document)
                : refuse(await docsAudienceRefusal(sources, audience.caller, bookGateKind(document)));
        };
    }

    if (metaType === 'doc') {
        // A doc's effective audience reads its IDENTITY — the `_packageId`
        // stamped on the body handed in, and its name ({@link docIdentityOf})
        // — against the books that claim it, never its content. The inputs
        // (books, corpus) are resolved once per gate; a door that hands in
        // several bodies has each judged by its own identity.
        let reader: Promise<{
            caller: AudienceCaller;
            canRead: DocAudienceReader;
            /** [#41946] The gate kind behind a refusal, for its message. */
            kindOf: (identity: Parameters<DocAudienceReader['doc']>[0]) => Promise<DocsGateKind>;
        }> | undefined;
        const resolveReader = () => (reader ??= (async () => {
            const books = await fetchAudienceBooks(sources);
            const audience = await resolveDocsAudience(sources, books);
            // No gated book anywhere → org suffices (and refuses no signed-in caller).
            if (audience.allReadable) {
                return { caller: audience.caller, canRead: READS_EVERY_DOC, kindOf: async () => 'either' as const };
            }
            const read = await readDocCorpus(sources);
            if ('fault' in read) throw read.fault;
            return {
                caller: audience.caller,
                canRead: audience.docReader(read.items),
                kindOf: (identity: Parameters<DocAudienceReader['doc']>[0]) =>
                    docGateKind(books, read.items, audience.caller, identity),
            };
        })());
        return async (document) => {
            if (document == null) return serve(document);
            // [#5563] `audience` is read off the DOCUMENT, never an
            // envelope — an envelope's name-less shape would grant everyone.
            const { caller, canRead, kindOf } = await resolveReader();
            // The doc is judged as it is SERVED: its own package and its name
            // ({@link docIdentityOf}), so a namesake's book never opens it.
            const identity = docIdentityOf(document);
            if (canRead.doc(identity)) return serve(document);
            return refuse(await docsAudienceRefusal(sources, caller, caller.authenticated ? await kindOf(identity) : 'either'));
        };
    }

    if (metaType === 'package') {
        // A package is served as every package door serves it
        // ({@link createPackageAnswer}); it is never refused here, since the
        // type is refused before the read ({@link metaTypeReadRefusal}).
        const answer = createPackageAnswer(sources);
        return async (document) => serve(document == null ? document : await answer(document));
    }

    return async (document) => serve(document);
}

// ── A package answer ──────────────────────────────────────────────────────────

/**
 * THE function every package answer goes through — see `./package-answer.ts`
 * for the rule. Bound here to the item rules of this module, so a rule added to
 * a type's gate reaches the packages that hold items of the type.
 *
 * Called once per request; the returned function answers as many packages as
 * the request serves, over one reading of the caller, the books and the docs.
 */
export function createPackageAnswer(
    sources: MetaItemReadGateSources,
): <T>(body: T, form?: PackageAnswerForm) => Promise<T> {
    return packageAnswerOf(
        { typeReadRefusal: metaTypeReadRefusal, itemReadGate: createMetaItemReadGate, policy: STORED_VERSION_DOOR_POLICY },
        sources,
    );
}

// ── THE list gate ─────────────────────────────────────────────────────────────

/**
 * [#20237] THE per-caller gate of one `/meta/:type` LIST answer — the list
 * twin of {@link createMetaItemReadGate}, called by both transports that serve
 * that read.
 *
 * ## Why one spelling
 *
 * `RestServer`'s `GET /meta/:type` ran these filters inline, and the runtime
 * dispatcher's `/meta` list branch — the only answer on a host that mounts
 * just the `${prefix}/*` catch-all — ran none of them. So a member `RestServer`
 * prunes listed a `{ permissionSet }`-gated doc there WITH its body
 * (`?include=content`), a set-gated book, an app whose `requiredPermissions`
 * they lack, and an ungated app with its gated nav entries — the item gate's
 * defect, one door over: the by-name reads refused what the list served.
 * Each transport now hands its list to THIS function, so a list gate added
 * here reaches both, and `meta-list-read-gate-parity.test.ts` in
 * `@objectstack/runtime` drives the same fixtures through both and holds the
 * answers equal.
 *
 * ## The gates, per type (unchanged from `RestServer`'s list route)
 *
 *  - `app` — for an authenticated caller, {@link filterAppForUser} over every
 *    app, all of them judged with ONE set of per-request inputs: the ADR-0057
 *    D10 service probe, [#7912] the nav-servability gate, [#19790] the
 *    docs-audience entry arm and [#42700] the dataset entry arm. An app withheld for ANY reason is left out — on
 *    a list, unpublished, `requiredPermissions` and an absent service all
 *    mean "not in your list" (the by-name read is where they differ, #8013).
 *    An anonymous caller's list is returned untouched, as it always was: the
 *    anonymous-deny floor answers it before this gate, on both transports.
 *  - `dashboard` — [#22639] first its own `requiredPermissions`, through
 *    {@link holdsRequiredPermissions}: a dashboard the caller does not hold
 *    every capability of is left out (the by-name read refuses it `403`).
 *    Then ADR-0057 D10 {@link filterDashboardForUser} over every dashboard
 *    left, when the deployment can be probed (fail OPEN otherwise). A
 *    per-DEPLOYMENT gate, not a per-caller one; it rides here because the
 *    list answers what the by-name read answers.
 *  - `view` — [#22639] {@link filterViewForUser} over every view: ONE view the
 *    caller does not hold is left out, a view container is listed minus the
 *    entries they do not hold. So `GET /meta/view?object=…`, the console's
 *    view switcher, lists only the views this caller may open.
 *  - `object` — [#22639] {@link filterObjectListViewsForUser} over every
 *    object, for a caller ADR-0106 D4 does not exempt — the by-name read's
 *    `object` arm.
 *  - `book` — ADR-0046 §6.7, each book's OWN audience, resolved over the
 *    listed books ({@link DocsAudience.admitsBook}).
 *  - `doc` — ADR-0046 §6.7, each doc's EFFECTIVE audience: the env's books
 *    ({@link fetchAudienceBooks} — a book-read fault THROWS, [#20129], so the
 *    list is not served rather than filtered against no books), over the
 *    env's doc corpus ({@link readDocCorpus}, the `/meta/doc/:name` read's
 *    own — a corpus-read fault THROWS likewise), each doc judged by its
 *    identity, so a listed doc reads exactly as its by-name read does. The
 *    fast path (no set-gated book anywhere) serves an authenticated caller
 *    every doc.
 *  - `skill` — [#40942] each skill without its `instructions` for a caller
 *    {@link mayReadSkillInstructions} does not admit — the item arm's rule.
 *  - `package` — each package through {@link createPackageAnswer}, the item
 *    arm's rule.
 *
 * Every other type is returned as given. One audience resolution, the docs
 * reads' own ({@link resolveDocsAudience}) — ⛔ no second resolver.
 *
 * NOT here, for the item gate's reasons: the ADR-0106 object mask, which each
 * transport threads through its own `fetch → mask → send` exit; and the list
 * route's PROJECTIONS, which withhold nothing from anyone — `?id=`,
 * `?object=`, the doc locale collapse and content slim, translation.
 *
 * ## Shape
 *
 * `metaType` is the SINGULAR type (the caller folds `/meta/docs` once, at its
 * boundary). The judge takes the list's ITEMS — each transport unwraps and
 * rewraps its own list envelope — and answers the SAME array when nothing
 * applies (an ungated type, an empty book or doc list, an anonymous caller's
 * app list, a deployment that cannot be probed), a new one otherwise; the
 * input is never mutated. A gate input that cannot be read REJECTS the judge:
 * the transport answers that fault, ⛔ never the unfiltered list.
 */
export function createMetaListReadGate(
    sources: MetaItemReadGateSources,
    metaType: string,
): (items: any[]) => Promise<any[]> {
    if (metaType === 'app') {
        return async (items) => {
            const ctx = await sources.resolveCaller();
            const sysPerms = callerSystemPermissions(ctx);
            if (!sysPerms) return items;
            const registered = await resolveRegisteredServices(sources.serviceProbe(ctx), items);
            const serviceGate = registered ? (n: string) => registered.has(n) : undefined;
            // [#7912] Resolved ONCE for the whole list — object metadata is a
            // per-request fact, not a per-app one.
            const servabilityGate = await resolveNavServability(sources) ?? undefined;
            // [#19790] Likewise once for the whole list: books, holdings and
            // the doc corpus are per-request facts about this caller.
            const docAudienceGate = await resolveNavDocAudience(sources, items);
            // [#42700] Likewise once: each dashboard, report and dataset is
            // judged once, however many apps' entries open it.
            const datasetAdmissionGate = await resolveNavDatasetAdmission(
                sources.navDatasetReads, ctx, items, sources.serviceProbe(ctx));
            return items
                .map((it: any) => filterAppForUser(
                    it, sysPerms, serviceGate, servabilityGate, docAudienceGate, datasetAdmissionGate))
                .filter((it: any) => it != null);
        };
    }

    if (metaType === 'dashboard') {
        return async (items) => {
            const ctx = await sources.resolveCaller();
            // [#22639] The audience first: a dashboard this caller may not open
            // is not in their list.
            const sysPerms = callerSystemPermissions(ctx);
            const kept = sysPerms
                ? items.filter((it: any) => !it || typeof it !== 'object'
                    || holdsRequiredPermissions(it.requiredPermissions, sysPerms))
                : items;
            const audience = kept.length === items.length ? items : kept;
            const registered = await resolveRegisteredServices(sources.serviceProbe(ctx), audience);
            if (!registered) return audience;
            const serviceGate = (n: string) => registered.has(n);
            return audience.map((it: any) => filterDashboardForUser(it, serviceGate));
        };
    }

    if (metaType === 'view') {
        return async (items) => {
            if (items.length === 0) return items;
            const sysPerms = callerSystemPermissions(await sources.resolveCaller());
            if (!sysPerms) return items;
            const { isAggregatedViewContainer } = await import('@objectstack/spec/ui');
            let changed = false;
            const out: any[] = [];
            for (const it of items) {
                const gated = filterViewForUser(it, sysPerms, isAggregatedViewContainer);
                if (gated !== it) changed = true;
                if (gated != null) out.push(gated);
            }
            return changed ? out : items;
        };
    }

    if (metaType === 'form') {
        // [ADR-0159] The list face of the `form` arm above: a form the caller
        // does not hold is left out.
        return async (items) => {
            if (items.length === 0) return items;
            const sysPerms = callerSystemPermissions(await sources.resolveCaller());
            if (!sysPerms) return items;
            const kept = items.filter((it: any) => !it || typeof it !== 'object'
                || holdsRequiredPermissions(it.requiredPermissions, sysPerms));
            return kept.length === items.length ? items : kept;
        };
    }

    if (metaType === 'object') {
        return async (items) => {
            if (items.length === 0) return items;
            const ctx = await sources.resolveCaller();
            const sysPerms = callerSystemPermissions(ctx);
            // [#46075] The list face of the item gate's `object` arm: handler
            // source is served to authors, whoever is exempt from the prune.
            const withSource = mayReadSkillInstructions(ctx);
            const prunes = !!sysPerms && !isObjectSchemaMaskExempt(ctx);
            if (withSource && !prunes) return items;
            let changed = false;
            const out = items.map((it: any) => {
                const sourced = withSource ? it : withoutHandlerSources('object', it);
                const gated = prunes ? filterObjectListViewsForUser(sourced, sysPerms) : sourced;
                if (gated !== it) changed = true;
                return gated;
            });
            return changed ? out : items;
        };
    }

    if (metaType === 'action' || metaType === 'hook' || metaType === 'job' || metaType === 'flow') {
        // The list face of the item gate's handler source arm: each action,
        // hook, job or flow without its handlers' source for a caller who may not
        // author metadata.
        return async (items) => {
            if (items.length === 0 || mayReadSkillInstructions(await sources.resolveCaller())) return items;
            let changed = false;
            const out = items.map((it: any) => {
                const served = withoutHandlerSources(metaType, it);
                if (served !== it) changed = true;
                return served;
            });
            return changed ? out : items;
        };
    }

    if (metaType === 'skill') {
        // [#40942] The list face of the `skill` arm above: each skill without
        // its `instructions` for a caller who may not read them.
        return async (items) => {
            if (items.length === 0 || mayReadSkillInstructions(await sources.resolveCaller())) return items;
            let changed = false;
            const out = items.map((it: any) => {
                const served = withoutSkillInstructions(it);
                if (served !== it) changed = true;
                return served;
            });
            return changed ? out : items;
        };
    }

    if (metaType === 'book') {
        return async (items) => {
            if (items.length === 0) return items;
            const audience = await resolveDocsAudience(sources, items);
            return items.filter((b: any) => b && typeof b === 'object' && audience.admitsBook(b));
        };
    }

    if (metaType === 'doc') {
        return async (items) => {
            if (items.length === 0) return items;
            const books = await fetchAudienceBooks(sources);
            const audience = await resolveDocsAudience(sources, books);
            // Fast path: with no gated book anywhere, every effective audience
            // admits an authenticated caller.
            if (audience.allReadable) return items;
            // [ADR-0046 §6.7] One verdict, one corpus: the environment's
            // docs, read the way `/meta/doc/:name` reads them, never the
            // listed docs — so a listed doc reads as its by-name read.
            const read = await readDocCorpus(sources);
            if ('fault' in read) throw read.fault;
            const canRead = audience.docReader(read.items);
            return items.filter((d: any) => !!d && typeof d === 'object' && canRead.doc(docIdentityOf(d)));
        };
    }

    if (metaType === 'package') {
        // The list face of the `package` arm above.
        return async (items) => {
            const answer = createPackageAnswer(sources);
            const served: any[] = [];
            for (const item of items) served.push(await answer(item));
            return served;
        };
    }

    return async (items) => items;
}

// ── Anonymous reachability of the `public` audience ───────────────────────────

/**
 * [#20320] The `/meta` READ route a transport is about to serve, named by its
 * SHAPE in that transport's own route table — never by string-matching a
 * request path, so a route added later cannot fall inside the exemption by
 * accident, and a plural spelling cannot fall outside it (#3984).
 *
 *  - `list` — `GET /meta/:type`;
 *  - `item` — `GET /meta/:type/:name`;
 *  - `book-tree` — `GET /meta/book/:name/tree` (the type segment is literal).
 *
 * A transport names only the shapes it serves: `RestServer` all three, the
 * runtime dispatcher `list` and `item` (it has no book-tree route).
 */
export type MetaPublicReadRoute = 'list' | 'item' | 'book-tree';

/**
 * [#3963 · #20320] Is this request a READ of the audience-gated book/doc
 * surface — the one metadata surface whose own declaration (`book.audience`)
 * can authorize an anonymous caller?
 *
 * Both transports' anonymous gates ask it, to grant an anonymous caller
 * REACHABILITY of these reads, so `audience: 'public'` works on a
 * secure-by-default deployment instead of only on one that opened its whole
 * data plane (ADR-0046 §6.7). Authorization stays with the reads' own §6.7
 * gate ({@link createMetaItemReadGate}, {@link createMetaListReadGate}), which
 * admits `'public'` only: `org` and `{ permissionSet }` audiences still refuse
 * an anonymous caller. Reads only — never a write or a publish — and book and
 * doc only: every other type (object, field, view, flow, …) keeps the
 * anonymous deny.
 *
 * Moved here from `RestServer` (#20320): the runtime dispatcher's `/meta`
 * domain opened with an unconditional anonymous deny, so a `public` book
 * answered `401` there while `RestServer` served it. One predicate, two
 * transports — each passes its own method, route shape and raw `:type`
 * segment, and the type is folded HERE, once.
 */
export function isPublicAudienceRead(
    method: unknown,
    route: MetaPublicReadRoute | undefined,
    type: unknown,
): boolean {
    if (String(method ?? '').toUpperCase() !== 'GET') return false;
    if (route === 'book-tree') return true;
    if (route !== 'list' && route !== 'item') return false;
    const folded = typeof type === 'string' ? canonicalMetaUrlType(type) : '';
    return folded === 'book' || folded === 'doc';
}

// ── The type-level read capability ────────────────────────────────────────────

/**
 * [#21087] The metadata types whose `/meta` READS require a platform
 * capability — judged per TYPE, once, at each transport's `/meta` entry,
 * before any store read; never per document.
 *
 * ## The rows, and why each capability
 *
 *  - `datasource` → `manage_platform_settings`. A datasource document is a
 *    driver plus its connection configuration (host, port, database, the user
 *    part of a URL, file paths) and the handle of its bound `sys_secret`. The
 *    datasource family's own door — `GET /api/v1/datasources[/:name]`,
 *    `admin-routes.ts` in `@objectstack/service-datasource`
 *    (`DATASOURCE_ADMIN_CAPABILITY`) — serves exactly that configuration and
 *    admits only this capability; its docblock records why a lower read gate
 *    is wrong for this class of data. The `/meta` doors serve the same stored
 *    document, so they admit the same callers.
 *  - `external_catalog` → `manage_platform_settings`. The cached remote-schema
 *    snapshot of a federated datasource: the same remote tables and columns
 *    the federation family's read door (`GET /datasources/:name/external/tables`,
 *    `FEDERATION_READ_CAPABILITY` in `./external-datasource-routes.ts`)
 *    introspects live and admits only this capability for.
 *
 * Both rows follow the rule `FEDERATION_READ_CAPABILITY`'s docblock states for
 * the federation twins: one operation reached through two mounted routes
 * cannot admit two different sets of callers. ⛔ A row here names the
 * capability the type's OWN door already requires — matched, never minted; a
 * type with no such door has no row.
 *
 * ## Why per type, at the entry, and not an arm of the document gate
 *
 * Every document of a listed type is refused alike, so the verdict reads
 * nothing but the caller and the type segment. Asked BEFORE the store read,
 * the answer is the same for a name that exists and for one that does not, so
 * the doors are no existence oracle — the property the datasource admin door
 * has by refusing before its service is resolved. An arm of
 * {@link createMetaItemReadGate} could not hold it: that gate runs after the
 * fetch, and several doors answer absence before it is asked.
 *
 * ## Which requests
 *
 * Every READ — `GET` and `HEAD` — whose `:type` segment folds to a listed
 * type, on every route shape: the list, the item read with each of its
 * switches (`?state=draft`, `?preview=draft`, `?layers=`, `?package=`),
 * `/published`, `/layers`, `/history`, `/audit`, `/diff` and `/references`.
 * Uniform, for the reason the datasource admin door gives for gating even its
 * static driver catalog: a family whose floor has one hole has to be read
 * route by route. Writes are not judged here — the save door keeps its own
 * admission (`metaWriteCapabilityVerdict`), and a write of a type whose own
 * write door requires more is judged by the twin below
 * ({@link metaTypeWriteRefusal}, #21124).
 *
 * Both transports ask {@link metaTypeReadRefusal} at their single `/meta`
 * entry, right after the anonymous deny: `RestServer`'s guarded registrar
 * (every route `registerMetadataEndpoints` mounts) and the runtime
 * dispatcher's `handleMetadataRequest`. ⛔ A row added here reaches both; a
 * check added in one transport alone is the split this module exists to close.
 *
 * [#27884] The table itself is `STORED_METADATA_TYPE_READ_CAPABILITIES`
 * (`@objectstack/metadata-core`), and this name is that same frozen object. The
 * engine's stored-row read gate (`@objectstack/objectql`) narrows every
 * caller-context read of `sys_metadata` / `sys_metadata_history` by the same
 * row, so no exit serves a document of a listed type to a caller this gate
 * refuses. A row is added THERE, and reaches both exits.
 */
export const META_TYPE_READ_CAPABILITIES: Readonly<Record<string, string>> = STORED_METADATA_TYPE_READ_CAPABILITIES;

/**
 * The capabilities ANY of which admits a read of the type `package`: the
 * cohort of `GET /packages`, `/packages/:id` and `/packages/:id/export`
 * (`requireReadCapability`, `packages/runtime/src/domains/packages.ts`), read
 * from the one constant that door reads. The `/meta` doors serve the same
 * installed packages, so they admit the same callers.
 *
 * Beside {@link META_TYPE_READ_CAPABILITIES} and not a row of it: that table is
 * shared with the engine's stored-row gate and names one capability per type.
 */
const PACKAGE_READ_CAPABILITIES: readonly string[] = OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES;

/** The capabilities a read of `folded` asks, any one of which is enough; `undefined` when it asks none. */
function typeReadCapabilities(folded: string): readonly string[] | undefined {
    if (folded === 'package') return PACKAGE_READ_CAPABILITIES;
    return Object.prototype.hasOwnProperty.call(META_TYPE_READ_CAPABILITIES, folded)
        ? [META_TYPE_READ_CAPABILITIES[folded]]
        : undefined;
}

/**
 * [#21087] Why a `/meta` read of a {@link META_TYPE_READ_CAPABILITIES} type is
 * not served — DATA, written by each transport in its own envelope, like
 * {@link MetaItemReadRefusal}. `401 UNAUTHENTICATED` (the shared anonymous-deny
 * code) to a caller with no identity, `403 PERMISSION_DENIED` (the
 * STANDARD-catalog code the datasource admin door answers) to one without the
 * capability.
 */
export type MetaTypeReadRefusal =
    | { status: 401; code: 'UNAUTHENTICATED'; message: string }
    | { status: 403; code: 'PERMISSION_DENIED'; message: string };

/**
 * [#21087] THE type-level read admission of the `/meta` surface — see
 * {@link META_TYPE_READ_CAPABILITIES} for the rows and the reasons.
 *
 * `method` is the request's verb (a transport that leaves it unset for a read
 * passes `'GET'`), `type` the RAW `:type` segment — folded HERE, once, through
 * `canonicalMetaUrlType`, the fold the protocol resolves a URL type by, so
 * `/meta/datasources` cannot fall outside the row `/meta/datasource` is in —
 * and `caller` the request's resolved execution context.
 *
 * Answers `undefined` — go on, nothing sent — for a write, for an unlisted
 * type, and for a caller whose resolved `systemPermissions` hold the row's
 * capability (for `package`, one of {@link PACKAGE_READ_CAPABILITIES}).
 * Otherwise the refusal. The message names the capability and nothing else: a
 * refused caller learns which grant to ask for, never whether a name exists.
 *
 * ⛔ No `isSystem` arm. Both transports resolve a `/meta` caller from the
 * request itself, and inbound HTTP never carries `isSystem`, so such an arm
 * could only ever be dead — and the datasource admin door reads the held set
 * alone, deliberately, so that the capability is the one policy. Admitting the
 * same callers means asking the same question.
 */
export function metaTypeReadRefusal(
    method: unknown,
    type: unknown,
    caller: unknown,
): MetaTypeReadRefusal | undefined {
    const verb = String(method ?? '').toUpperCase();
    if (verb !== 'GET' && verb !== 'HEAD') return undefined;
    if (typeof type !== 'string' || type.length === 0) return undefined;
    const folded = canonicalMetaUrlType(type);
    const capabilities = typeReadCapabilities(folded);
    if (!capabilities) return undefined;
    const ctx = caller && typeof caller === 'object'
        ? caller as { userId?: unknown; systemPermissions?: unknown }
        : undefined;
    if (!ctx?.userId) {
        return { status: ANONYMOUS_DENY_STATUS, code: ANONYMOUS_DENY_CODE, message: ANONYMOUS_DENY_MESSAGE };
    }
    const held = Array.isArray(ctx.systemPermissions) ? ctx.systemPermissions : [];
    if (capabilities.some((capability) => held.includes(capability))) return undefined;
    return {
        status: 403,
        code: 'PERMISSION_DENIED',
        message: `Reading ${folded} metadata requires the ${capabilities.map((c) => `\`${c}\``).join(' or ')} capability.`,
    };
}

// ── The type-level write capability ───────────────────────────────────────────

/**
 * [#21124] The metadata types whose `/meta` WRITES require a platform
 * capability beyond the authoring admission every write door already asks
 * (`metaWriteCapabilityVerdict`) — the write-side twin of
 * {@link META_TYPE_READ_CAPABILITIES}, judged the same way: per TYPE, once, at
 * each transport's `/meta` entry, before any handler resolves the protocol or
 * writes the store; never per document.
 *
 * ## The rows, and why each capability
 *
 *  - `datasource` → `manage_platform_settings`. The datasource family's own
 *    write doors — `POST /api/v1/datasources`, `PATCH` and `DELETE
 *    /api/v1/datasources/:name` (`admin-routes.ts` in
 *    `@objectstack/service-datasource`, `DATASOURCE_ADMIN_CAPABILITY`) —
 *    create, update and remove the same stored definition a `/meta` write of
 *    this type persists, and admit only this capability. One operation reached
 *    through two mounted doors cannot admit two different sets of callers.
 *  - `knowledge_source` → `manage_knowledge_sources` (ADR-0161 K4, guard one;
 *    ruled on #37304, Q2 = B). Saving a knowledge source sends the fields it
 *    lists, for every record it selects, to the embedding provider and starts
 *    an index build that may be billed, so authoring one is granted on its
 *    own: held by default by platform administrators only
 *    (`ADMIN_FULL_ACCESS_CAPABILITIES`), and asked BESIDE `manage_metadata`,
 *    which the door itself still asks. A grant on the indexed object's
 *    records is not read here and implies nothing. This type has no write
 *    door outside `/meta`, so the capability is the ruling's, and these doors
 *    are where it is asked: REST and the dispatcher at their `/meta` entry,
 *    and the MCP draft door (`mcp-authoring.ts`) with the human as the caller.
 *
 * ## Why `external_catalog` has no row here
 *
 * Its READ row exists because its read door requires
 * `manage_platform_settings`. Its WRITE door — `POST
 * /datasources/:name/external/refresh-catalog` — requires, for the write,
 * `FEDERATION_WRITE_CAPABILITY` (`manage_metadata`, in
 * `./external-datasource-routes.ts`), which every `/meta` write door already
 * demands. ⛔ A row here names the capability the type's own WRITE door
 * requires FOR THE WRITE — matched, never minted here (a capability no other
 * door asks enters by a maintainer's ruling, as `knowledge_source`'s did); a
 * type whose write door asks nothing beyond the authoring admission for the
 * write has no row.
 *
 * That door also requires `manage_platform_settings` (the 2026-11-03 ruling:
 * seeing a datasource's remote structure needs the read capability on every
 * route, writes included), and for what it ANSWERS, not for the write: it
 * answers with the snapshot it wrote. The `/meta` write doors answer a
 * receipt — the save, the publish, the rollback and the delete each return
 * `success` with a version token or `seq`, never the stored document (their
 * declared return types in `@objectstack/metadata-protocol`) — so there is no
 * remote structure for that requirement to guard here. Where `/meta` does
 * answer the snapshot, it already asks it: the READ row above.
 *
 * ## Which requests
 *
 * Every write verb — `PUT`, `POST`, `PATCH`, `DELETE` — whose `:type` segment
 * folds to a listed type, on every route shape: the item save in each of its
 * modes (a draft included), the reset, `/publish` and `/rollback`, and any
 * write verb a transport answers on a read route. A route with no `:type`
 * segment (`POST /meta/_migrate-stored`) is not judged here. The authoring
 * admission still runs after this one: a holder of the capability is also
 * asked for `manage_metadata` by the door itself, as before.
 */
export const META_TYPE_WRITE_CAPABILITIES: Readonly<Record<string, string>> = Object.freeze({
    datasource: 'manage_platform_settings',
    knowledge_source: 'manage_knowledge_sources',
});

/** The verbs {@link metaTypeWriteRefusal} judges. */
const META_WRITE_VERBS: ReadonlySet<string> = new Set(['PUT', 'POST', 'PATCH', 'DELETE']);

/**
 * [#21124] Why a `/meta` write of a {@link META_TYPE_WRITE_CAPABILITIES} type is
 * not taken — the same two arms, envelope and codes as
 * {@link MetaTypeReadRefusal}.
 */
export type MetaTypeWriteRefusal = MetaTypeReadRefusal;

/**
 * [#21124] THE type-level write admission of the `/meta` surface — see
 * {@link META_TYPE_WRITE_CAPABILITIES} for the row and the reason.
 *
 * Same inputs and same folding as {@link metaTypeReadRefusal}: `method` the
 * request's verb, `type` the RAW `:type` segment (folded here through
 * `canonicalMetaUrlType`, so `/meta/datasources` cannot fall outside the row
 * `/meta/datasource` is in), `caller` the
 * request's resolved execution context.
 *
 * Answers `undefined` — go on, nothing sent — for a read verb, for an unlisted
 * type, and for a caller whose resolved `systemPermissions` hold the row's
 * capability. Otherwise the refusal, decided before the door resolves the
 * protocol, so nothing is written and the answer is the same whether or not
 * the named item exists. The message names the capability and nothing else.
 *
 * ⛔ No `isSystem` arm, for the reason {@link metaTypeReadRefusal} gives:
 * inbound HTTP never carries `isSystem`, and the datasource admin door reads
 * the held set alone.
 */
export function metaTypeWriteRefusal(
    method: unknown,
    type: unknown,
    caller: unknown,
): MetaTypeWriteRefusal | undefined {
    const verb = String(method ?? '').toUpperCase();
    if (!META_WRITE_VERBS.has(verb)) return undefined;
    if (typeof type !== 'string' || type.length === 0) return undefined;
    const folded = canonicalMetaUrlType(type);
    if (!Object.prototype.hasOwnProperty.call(META_TYPE_WRITE_CAPABILITIES, folded)) return undefined;
    const capability = META_TYPE_WRITE_CAPABILITIES[folded];
    const ctx = caller && typeof caller === 'object'
        ? caller as { userId?: unknown; systemPermissions?: unknown }
        : undefined;
    if (!ctx?.userId) {
        return { status: ANONYMOUS_DENY_STATUS, code: ANONYMOUS_DENY_CODE, message: ANONYMOUS_DENY_MESSAGE };
    }
    const held = Array.isArray(ctx.systemPermissions) ? ctx.systemPermissions : [];
    if (held.includes(capability)) return undefined;
    return {
        status: 403,
        code: 'PERMISSION_DENIED',
        message: `Writing ${folded} metadata requires the \`${capability}\` capability.`,
    };
}

// ── The by-name doors' query: one decision, both transports ───────────────────
//
// [#23072] Ruling 6138588561 (option B): the query a by-name `/meta` door
// accepts is judged by ONE function both transports call
// ({@link metaItemQueryRefusal}), with the member selector's ONE reading
// ({@link metaMemberSelector}) beside it. Until it existed the closed sets and
// their sentences lived in `RestServer` alone, so the runtime dispatcher's
// copies of these doors — the only answer on a host that mounts just the
// `${prefix}/*` catch-all (`@objectstack/hono`'s `createHonoApp`) — declared no
// set: `?member=zh-CN` was answered with the canonical member, and every other
// name was dropped. The sets below moved here, unchanged, out of
// `rest-server.ts`, which imports them for its own doors and re-exports them.

/**
 * [#22877] The bundle member selector's query parameter on the by-name `/meta`
 * doors (ruling 6116165299, Q2 i): GET, DELETE, `/history`, `/publish` and
 * `/rollback` on `/meta/:type/:name` each carry it in their closed set, and
 * [#26699] `/layers` too (the ruling's door list extended to the layered read
 * by the option-A ruling on #26649).
 * Named after the discriminator's concept (`sys_metadata.bundle_member`) and
 * type-neutral — ⛔ never `locale`, which on `/meta` already names the
 * response translation locale (`extractLocale`).
 */
export const META_ITEM_MEMBER_PARAM = 'member';

/**
 * [#22877] The closed query-parameter set of `GET {metaPath}/:type/:name`,
 * which declared none before the selector joined it.
 *
 * **Measured** from the handler's read points and the helpers it calls:
 * `layers` (the deprecated layered spelling, `wantsMetaItemLayers`), `state`
 * and `preview` (the two admitted draft switches), `package` (the cache bypass,
 * `metaItemPackageBinding`, and the layered read's `serveMetaItemLayered`),
 * and `locale` — read a frame down, by `extractLocale` behind the cached arm's
 * validator and every `translateMetaEnvelope` / `createMetaItemAnswer`
 * translation, never in the handler body; omitting it would 400 every
 * `?locale=zh-CN` read that works today. Plus {@link META_ITEM_MEMBER_PARAM}.
 *
 * [#23072] The runtime dispatcher's item read reads the same six, measured on
 * `handleMetadataRequest`'s two-segment `GET`: `state` and `preview` in the
 * branch, `package` through `metaItemPackageBinding`, `layers` through
 * `wantsMetaItemLayers`, `locale` through `metaRequestLocale` behind
 * `createMetaItemAnswer`, and the member through {@link metaMemberSelector}.
 *
 * [ADR-0150 D3, #32310] …and {@link META_ITEM_CALLER_PACKAGE_PARAM}, the caller
 * arm: read by both transports before the item read, which it rewrites to the
 * resolved holder's `?package=` (rule 4 of {@link metaItemQueryRefusal} keeps
 * it to the types that serve it).
 */
export const META_ITEM_READ_PARAMS: readonly string[] = [
    'layers', 'state', 'preview', 'package', 'locale', META_ITEM_MEMBER_PARAM, 'callerPackage',
];

/**
 * [ADR-0150 D3, #32310] The caller arm of the by-name read: the package the
 * READER belongs to (a dashboard, report or list view's chart in package P),
 * from which the name resolves by D3 — P's own item, else the unique holder in
 * P's declared closure plus `sys`, else `409 RESOURCE_CONFLICT` naming the
 * candidates. Distinct from `?package=`, the exact qualifier (D5), which names
 * the HOLDER. A package id, never a namespace; read only from this parameter,
 * ⛔ never from a header or the session.
 */
export const META_ITEM_CALLER_PACKAGE_PARAM = 'callerPackage';

/**
 * [ADR-0150 D3, #32310] The types whose by-name read takes
 * {@link META_ITEM_CALLER_PACKAGE_PARAM}: `dataset`, the one type whose
 * readers know the package they belong to and may name a dependency's item.
 * Every other type refuses the arm `400` (rule 4 of
 * {@link metaItemQueryRefusal}), ⛔ never reads it as absent.
 */
export const META_ITEM_CALLER_PACKAGE_TYPES: readonly string[] = Object.freeze(['dataset']);

/**
 * [#23072] The closed set of `PUT {metaPath}/:type/:name` (the save).
 * **Measured** from the handler and the helper it calls: `force` (the
 * destructive-change acknowledgement), `package` (the saved row's binding,
 * `metaItemPackageBinding`), and `mode` and [#24395] `surface` (the save's
 * authoring surface) and [#39998] `createOnly` (the save's create intent) —
 * read a frame down, by `metaSaveRequestOptions`
 * (`./meta-save-request.ts`), beside the `If-Match` / `If-None-Match` headers
 * it reads. The capability, walled-catalog and actor gates read the session,
 * not the query. The same names the door's multiplicity guard declares.
 *
 * ⛔ No member selector: the save is BODY-addressed (ruling 6116165299) — the
 * member it writes is named by the body's own discriminator field
 * (`email_template`'s `locale`), and `SaveMetaItemRequest` declares no
 * selector. A `?member=zh-CN` beside an `en-US` body is refused, not read.
 */
export const META_ITEM_SAVE_PARAMS: readonly string[] = ['force', 'package', 'mode', 'surface', 'createOnly'];

/**
 * [#23072] The closed set of `GET {metaPath}/:type/:name/layers`.
 * **Measured**: `package`, read a frame down by `serveMetaItemLayered` (the
 * layered read's package scope, `metaItemPackageBinding`); the masker and
 * the read gate read the session. The runtime dispatcher's `/layers` reads the
 * same name, through the same binding.
 *
 * [#26699] …and {@link META_ITEM_MEMBER_PARAM}: the layered view of ONE bundle
 * member (an `email_template` locale), read through {@link metaMemberSelector}
 * on both doors and judged by the protocol's one reading, as on the item read.
 * Absent, the canonical member's layers, as before. A member on a type with no
 * members, and a blank or overlong one, is the protocol's located 400; a member
 * nothing holds is the door's absent answer, ⛔ never the canonical member's
 * layers. The deprecated `?layers=` spelling on the item read still names no
 * member (rule 3 of {@link metaItemQueryRefusal}): its successor is this door.
 */
export const META_ITEM_LAYERS_PARAMS: readonly string[] = ['package', META_ITEM_MEMBER_PARAM];

/**
 * [#23072] The closed set of `GET {metaPath}/:type/:name/published`: EMPTY.
 * **Measured**: the handler reads no query parameter, and neither do the
 * helpers it calls (`resolveObjectMasker`, `resolveProtocol`,
 * `resolveMetadataService`, the read gate); the published document is asked of
 * the type and the name alone. Neither does the runtime dispatcher's
 * `/published`.
 */
export const META_ITEM_PUBLISHED_PARAMS: readonly string[] = [];

/**
 * [#23072] The closed set of the runtime dispatcher's `PUT /meta/:type/:name`:
 * {@link META_ITEM_SAVE_PARAMS} less `force`. **Measured** on that branch of
 * `handleMetadataRequest`: `package` (`metaItemPackageBinding`), `mode` and
 * `surface` (`metaSaveRequestOptions`) — the names `RestServer`'s save reads through the
 * same two shared readers. `force` is the one name that door was ruled never to
 * take (#11095, settled: its `409 DESTRUCTIVE_CHANGE` remedy already says "the
 * dispatcher's `PUT /meta` accepts no `force`"), so a `?force=true` there is
 * refused like every other name the door does not read — never dropped, which
 * answered the save as if the caller had not asked.
 */
const META_ITEM_SAVE_UNFORCED_PARAMS: readonly string[] = Object.freeze(
    META_ITEM_SAVE_PARAMS.filter((name) => name !== 'force'),
);

/**
 * [#23072] The by-name `/meta` doors {@link metaItemQueryRefusal} judges:
 *
 *  - `item` — `GET /meta/:type/:name`, on both transports;
 *  - `layers` — `GET /meta/:type/:name/layers`;
 *  - `published` — `GET /meta/:type/:name/published`;
 *  - `save` — `PUT /meta/:type/:name` as the runtime dispatcher serves it,
 *    which takes no `force`. `RestServer`'s save door reads `force` too, and
 *    keeps its own gate over {@link META_ITEM_SAVE_PARAMS}.
 */
export type MetaItemQueryDoor = 'item' | 'layers' | 'published' | 'save';

/**
 * [#23072] Each door's closed set (`accepted`) and the names of it the door
 * reads ONCE (`once` — the list `RestServer`'s door declares to
 * `refuseRepeatedQueryParams`). `locale` is outside the item read's: its one
 * reader, `metaRequestLocale`, sends a repeated value to the default locale.
 */
const META_ITEM_QUERY_DOORS: Readonly<Record<MetaItemQueryDoor, {
    readonly accepted: readonly string[];
    readonly once: readonly string[];
}>> = Object.freeze({
    item: {
        accepted: META_ITEM_READ_PARAMS,
        once: ['layers', 'state', 'preview', 'package', META_ITEM_MEMBER_PARAM, META_ITEM_CALLER_PACKAGE_PARAM],
    },
    layers: { accepted: META_ITEM_LAYERS_PARAMS, once: ['package', META_ITEM_MEMBER_PARAM] },
    published: { accepted: META_ITEM_PUBLISHED_PARAMS, once: [] },
    save: { accepted: META_ITEM_SAVE_UNFORCED_PARAMS, once: META_ITEM_SAVE_UNFORCED_PARAMS },
});

/** [#22877] The item read's refusal of a member named on the layered view — `RestServer`'s sentence, byte for byte. */
const LAYERED_VIEW_MEMBER_MESSAGE =
    `The "${META_ITEM_MEMBER_PARAM}" selector is not served by the layered view `
    + `(\`?layers=\`), which shows the canonical member's layers. Read one member with `
    + `\`?${META_ITEM_MEMBER_PARAM}=\` alone.`;

/**
 * [#23072] Why a by-name `/meta` door refuses its QUERY — DATA, written by each
 * transport in its own envelope, like {@link MetaTypeReadRefusal}. Always `400
 * VALIDATION_ERROR`, the code the recognition and arity rules answer
 * everywhere; `rule` names which of the three refused, because `RestServer`'s
 * item read answers the third at a different point (see
 * {@link metaItemQueryRefusal}). The arity doors answer a fourth,
 * `bracketed-parameter` ({@link metaBracketedFilterRefusal}).
 */
export interface MetaItemQueryRefusal {
    readonly status: 400;
    readonly code: 'VALIDATION_ERROR';
    readonly message: string;
    readonly rule: 'unknown-parameter' | 'repeated-parameter' | 'layered-member' | 'bracketed-parameter' | 'names-on-package'
        | 'caller-package' | 'filter-not-served' | 'state-value' | 'preview-value';
}

/**
 * [#23072] THE query decision of a by-name `/meta` door, for both transports —
 * ruling 6138588561, option B: one judgment, so a door's set, its sentences and
 * their order cannot drift between `RestServer` and the runtime dispatcher, and
 * a name a door starts reading reaches both.
 *
 * The rules, in order; the first that holds is the answer:
 *
 *  1. **recognition** (AGENTS.md route rule 5) — a name outside the door's
 *     closed set, answered with the located sentence `refuseUnknownQueryParams`
 *     answers (`unknownQueryParamRefusalMessage`, `./query-allowlist.ts`): every
 *     name not understood, and every name accepted;
 *  2. **arity** — a single-valued name supplied more than once, answered with
 *     the multiplicity rule's sentence (`repeatedQueryParamMessage`, its
 *     portable half). A name supplied ONCE as a one-element array is unwrapped
 *     IN PLACE, exactly as `refuseRepeatedQueryParams` unwraps it, so every read
 *     after this one sees the string — ⛔ ask this before any other read of the
 *     query;
 *  3. **`item` only: a member on the layered view** — `?layers=` shows the
 *     canonical member's layers and reads no member, so one named beside it is
 *     refused rather than answered with another member's layers. [#26699] The
 *     `layers` door's own set takes the member; only the deprecated spelling
 *     stays member-less.
 *  4. **`item` only: the caller arm** ([ADR-0150 D3, #32310],
 *     {@link META_ITEM_CALLER_PACKAGE_PARAM}) — refused when it names no
 *     package, beside `?package=` (two addresses on one read: the exact
 *     qualifier and the caller's resolution; neither is picked), or on a
 *     `target.type` outside {@link META_ITEM_CALLER_PACKAGE_TYPES} (a type
 *     that does not serve it; an unnamed type fails closed). `all` names no
 *     package, as it does for `?package=`. Answered at the entry, with rules 1
 *     and 2, and asked before rule 3, which the transports answer later.
 *  5. **`item` only: the value of `?state=`** ([#41943],
 *     `metaItemStateValueRefusalMessage` in `./meta-item-state-value.ts`) —
 *     a value outside the lifecycle vocabulary `GetMetaItemRequestSchema.state`
 *     declares (`active`, `draft`, in any case), blank included, is refused
 *     rather than read as an absent switch and answered with the active item.
 *     Answered at the entry, with rules 1, 2 and 4; asked after rule 4 and
 *     before rule 3.
 *  6. **`item` only: the value of `?preview=`** ([#42057],
 *     {@link metaPreviewValueRefusal}) — any value but `draft` (in any case),
 *     blank included, is refused rather than read as an absent switch and
 *     answered with the published item. Asked right after rule 5.
 *
 * `undefined` — go on, nothing sent — otherwise. A query that is not an object
 * carries no name, so it is judged by rule 3 alone (and passes it).
 *
 * Where each transport answers: rules 1 and 2 at the door's entry, before any
 * service is resolved; rule 3 where the item read chooses the layered view,
 * after the protocol and the caller's mask posture are resolved — where
 * `RestServer` has always answered it. `RestServer` writes rules 1 and 2 in
 * the nested `{ error: { code, message } }` its recognition and arity gates
 * write, and throws rule 3 to its route error door, so each of its answers is
 * byte for byte the one it gave before this decision; the runtime dispatcher
 * writes all three through `deps.error`, in its own envelope, with the same
 * `error.code` and message.
 *
 * ⛔ The VALUE of `?member=` is not judged here: it is the protocol's
 * (`resolveBundleMemberSelector` in `@objectstack/metadata-protocol`), once,
 * for every transport — see {@link metaMemberSelector}.
 */
export function metaItemQueryRefusal(
    door: MetaItemQueryDoor,
    query: unknown,
    target?: { readonly type?: unknown },
): MetaItemQueryRefusal | undefined {
    const { accepted, once } = META_ITEM_QUERY_DOORS[door];
    if (query && typeof query === 'object') {
        const unknownMessage = unknownQueryParamRefusalMessage(query, accepted);
        if (unknownMessage !== undefined) {
            return { status: 400, code: 'VALIDATION_ERROR', message: unknownMessage, rule: 'unknown-parameter' };
        }
        const repeated = repeatedOnceRefusal(query as Record<string, unknown>, once);
        if (repeated) return repeated;
    }
    // [#32310] Rule 4 is asked BEFORE rule 3, never after it: both transports
    // let rule 3 through at the entry (they answer it later, where the read
    // chooses the layered view) and resolve the caller arm before that, so a
    // rule 4 refusal decided after rule 3 was never answered — the arm then
    // resolved on a type that does not serve it, or beside `?package=`.
    if (door === 'item' && query && typeof query === 'object') {
        const message = metaItemCallerPackageRefusalMessage(query as Readonly<Record<string, unknown>>, target?.type);
        if (message !== undefined) return { status: 400, code: 'VALIDATION_ERROR', message, rule: 'caller-package' };
        // [#41943] Rule 5: a `?state=` value the read does not understand.
        const stateMessage = metaItemStateValueRefusalMessage(query as Readonly<Record<string, unknown>>);
        if (stateMessage !== undefined) {
            return { status: 400, code: 'VALIDATION_ERROR', message: stateMessage, rule: 'state-value' };
        }
        // [#42057] Rule 6: a `?preview=` value the read does not understand.
        const previewRefusal = metaPreviewValueRefusal(query);
        if (previewRefusal) return previewRefusal;
    }
    if (door === 'item'
        && wantsMetaItemLayers(query as Readonly<Record<string, unknown>> | undefined)
        && metaMemberSelector(query).member !== undefined) {
        return { status: 400, code: 'VALIDATION_ERROR', message: LAYERED_VIEW_MEMBER_MESSAGE, rule: 'layered-member' };
    }
    return undefined;
}

/**
 * [ADR-0150 D3, #32310] Rule 4 of {@link metaItemQueryRefusal}: why the caller
 * arm cannot be read on this read, or `undefined` when it is absent or
 * readable. Each sentence names both parameters, so a caller sees which
 * address it sent and which one it meant. The dataset query door
 * (`POST /analytics/dataset/query`, `type` `dataset`) asks it too, so the arm
 * refuses in one set of words on every door that takes it.
 */
export function metaItemCallerPackageRefusalMessage(
    query: Readonly<Record<string, unknown>>,
    type: unknown,
): string | undefined {
    if (!Object.prototype.hasOwnProperty.call(query, META_ITEM_CALLER_PACKAGE_PARAM)) return undefined;
    const caller = query[META_ITEM_CALLER_PACKAGE_PARAM];
    // `all` is refused with the blank value: the exact qualifier reads it as
    // naming no package (`metaItemPackageBinding`), so an `all` that reached
    // the resolution would fall through to the bare read, which the arm never
    // answers.
    if (typeof caller !== 'string' || caller.trim() === '' || caller === 'all') {
        return `\`?${META_ITEM_CALLER_PACKAGE_PARAM}=\` must name the package id of the item that reads this one; it names `
            + 'no package. Send the reader\'s package id, or address the holder exactly with `?package=`.';
    }
    if (query.package !== undefined) {
        return `\`?${META_ITEM_CALLER_PACKAGE_PARAM}=\` (the reader's package, resolved by its dependencies) and `
            + '`?package=` (the holder, exactly) name two addresses on one read, and neither is picked. Send one of the two '
            + '(ADR-0150 D3, D5).';
    }
    const singular = typeof type === 'string' ? canonicalMetaUrlType(type) : undefined;
    if (singular === undefined || !META_ITEM_CALLER_PACKAGE_TYPES.includes(singular)) {
        return `\`?${META_ITEM_CALLER_PACKAGE_PARAM}=\` is served on the by-name read of ${META_ITEM_CALLER_PACKAGE_TYPES.join(', ')} `
            + `only, not ${typeof type === 'string' && type !== '' ? `'${type}'` : 'this type'}. Read this item bare, or `
            + 'address its holder exactly with `?package=`.';
    }
    return undefined;
}

/**
 * [ADR-0150 D3, #32310] The protocol read the caller arm asks
 * (`ObjectStackProtocolImplementation.resolveCallerPackageAddress` in
 * `@objectstack/metadata-protocol`, spelled structurally and feature-detected:
 * this package reaches the protocol as a service).
 */
export interface MetaCallerPackageProtocol {
    resolveCallerPackageAddress?(request: { type: string; name: string; callerPackageId: string; member?: string }):
        | { readonly kind: 'package'; readonly packageId: string }
        | { readonly kind: 'environment' };
}

/**
 * [ADR-0150 D3, #32310] THE caller arm of the by-name item read, for both
 * transports: when `query` carries {@link META_ITEM_CALLER_PACKAGE_PARAM}
 * (rule 4 of {@link metaItemQueryRefusal} has admitted it), resolve the name
 * from that package by D3 and answer the query the item read then reads — the
 * resolved holder as `?package=`, the exact qualifier, with the caller arm
 * removed — so the holder's bound overlay, drafts, lock and every read gate
 * after it answer exactly as that address answers. `undefined` when the query
 * names no caller.
 *
 * @throws the protocol's `PackageScopedNameRefusedError` (`409
 *   RESOURCE_CONFLICT`, naming the candidates) when the rule refuses.
 * @throws `503 SERVICE_UNAVAILABLE` when the composed protocol cannot resolve
 *   by caller: the arm fails closed, ⛔ never a bare read.
 */
export function metaCallerPackageQuery(
    protocol: unknown,
    request: { readonly type: string; readonly name: string; readonly member?: string },
    query: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
    const callerPackageId = query?.[META_ITEM_CALLER_PACKAGE_PARAM];
    if (typeof callerPackageId !== 'string') return undefined;
    const resolver = (protocol as MetaCallerPackageProtocol | undefined)?.resolveCallerPackageAddress;
    if (typeof resolver !== 'function') {
        throw Object.assign(
            new Error(`The ${request.type} "${request.name}" could not be resolved from package "${callerPackageId}": this `
                + "deployment's metadata protocol has no caller-package resolution. This is a server-side fault."),
            { code: 'SERVICE_UNAVAILABLE', status: 503 },
        );
    }
    const address = resolver.call(protocol, {
        type: canonicalMetaUrlType(request.type),
        name: request.name,
        callerPackageId,
        ...(request.member !== undefined ? { member: request.member } : {}),
    });
    const { [META_ITEM_CALLER_PACKAGE_PARAM]: _caller, ...rest } = query as Record<string, unknown>;
    return address.kind === 'package' ? { ...rest, package: address.packageId } : rest;
}

/**
 * The arity rule (`refuseRepeatedQueryParams`'s), as DATA: the first name of
 * `once` supplied more than once is refused with the multiplicity sentence, and
 * a name supplied once as a one-element array (or not at all, as an empty one)
 * is unwrapped IN PLACE, so every read after this one sees the string. One
 * implementation for {@link metaItemQueryRefusal}'s rule 2 and
 * {@link metaQueryArityRefusal}.
 */
function repeatedOnceRefusal(
    record: Record<string, unknown>,
    once: readonly string[],
): MetaItemQueryRefusal | undefined {
    for (const name of once) {
        const raw = record[name];
        if (!Array.isArray(raw)) continue;
        const read = readSingleQueryValue(raw as string[]);
        if (!read.ok) {
            return {
                status: 400,
                code: 'VALIDATION_ERROR',
                message: repeatedQueryParamMessage(name, read.count),
                rule: 'repeated-parameter',
            };
        }
        record[name] = read.value;
    }
    return undefined;
}

/**
 * [#23214] The `/meta` doors that read their query under the ARITY rule. None
 * of the last three declares a closed query set, so recognition (rule 1 of
 * {@link metaItemQueryRefusal}) never applies to them; [#29236] the list
 * declares one ({@link META_LIST_QUERY_PARAMS}), asked first, by
 * {@link metaListQueryRefusal}.
 *  - `list` — `GET /meta/:type`;
 *  - `book-tree` — `GET /meta/book/:name/tree`;
 *  - `drafts` — `GET /meta/_drafts`;
 *  - `state` — `GET /meta/object/:name/state/:field`, the state machine read.
 */
export type MetaQueryArityDoor = 'list' | 'book-tree' | 'drafts' | 'state';

/**
 * [#23214] Each door's single-valued names, as ONE spelling for both
 * transports. `RestServer`'s door hands its list to `refuseRepeatedQueryParams`,
 * and the runtime dispatcher's twin asks {@link metaQueryArityRefusal} over
 * it, so a name one transport starts reading once reaches the other too.
 *
 *  - `list`: `?package=` scopes the read, `?preview=` is the draft overlay,
 *    `?object=` is the view switcher's one object, `?include=` the doc list's
 *    one inclusion, and `?id=` the app list's one app. Each is compared or
 *    joined as one value, so a repeat would become a name no item has (`'a,b'`)
 *    or a filter that matches nothing, or would read as absent: for `package`,
 *    a list of every package. [#29236] `?names=` is the list's batch by-names
 *    filter, ONE comma-separated value ({@link metaListNames}): a repeat would
 *    be two lists of names, of which reading either one drops the other.
 *  - `book-tree`: `?package=` scopes the book and doc reads.
 *  - `drafts`: `?package=` and `?type=` each narrow the draft list to one
 *    package and one type; a repeat reached `listDrafts` as an array. [#31490]
 *    `?package=` is the list's spelling, read through the same binding; the
 *    door read `?packageId=` before, which is retired.
 *  - `state`: `?from=` is ONE current state; a repeat became the joined name
 *    `'a,b'`, which matches no transition key, so the answer was a dead end.
 *
 * Declared in this order on purpose: two repeated names answer for the first.
 */
export const META_QUERY_ARITY_DOORS: Readonly<Record<MetaQueryArityDoor, readonly string[]>> = Object.freeze({
    list: Object.freeze(['package', 'preview', 'object', 'include', 'id', 'names']),
    'book-tree': Object.freeze(['package']),
    drafts: Object.freeze(['package', 'type']),
    state: Object.freeze(['from']),
});

/**
 * [#23214] The arity decision of a `/meta` {@link MetaQueryArityDoor}, as DATA
 * each transport writes in its own envelope. It returns the first name of the
 * door's {@link META_QUERY_ARITY_DOORS} entry that was supplied more than once,
 * as `400 VALIDATION_ERROR` with `repeatedQueryParamMessage`'s sentence, which
 * is the answer `RestServer`'s door gives through `refuseRepeatedQueryParams`;
 * then a bracketed narrowing filter ({@link metaBracketedFilterRefusal}), which
 * `RestServer`'s door asks right after its multiplicity gate. It returns
 * `undefined` otherwise, and has then unwrapped a one-element array in place.
 * ⛔ Ask it before any read of the door's query.
 */
export function metaQueryArityRefusal(door: MetaQueryArityDoor, query: unknown): MetaItemQueryRefusal | undefined {
    if (!query || typeof query !== 'object') return undefined;
    return repeatedOnceRefusal(query as Record<string, unknown>, META_QUERY_ARITY_DOORS[door])
        ?? metaBracketedFilterRefusal(door, query);
}

/**
 * [#29236] The closed query-parameter set of `GET /meta/:type`, the list
 * (AGENTS.md 〈Route & surface ownership〉 rule 5; the ingress policy in
 * `./query-allowlist.ts`). It declared none, so every name it does not read
 * was ignored: `?names=` before this card, a misspelt `?name=`, or `?ids=`
 * each answered the whole list with `200`, which a caller cannot tell from a
 * filter that matched everything.
 *
 * **Measured** from the read points of both transports' list and of the chain
 * they share ({@link createMetaListAnswer}): `package` (the scope,
 * `metaItemPackageBinding`), `preview` (the draft overlay), `object` (the view
 * switcher), `include` (the doc bodies, the position grants), `id` (the app
 * list's one app), `names` (the batch by-names filter, {@link metaListNames}),
 * and `locale` — read a frame down, by {@link metaRequestLocale} behind the doc
 * locale collapse and the translation step, never in a handler body. The
 * maintainer's ruling named the first six; `locale` joins them because the list
 * already reads it, so leaving it out would turn every working
 * `?locale=zh-CN` list read into a `400` (the item read's closed set carries it
 * for the same reason, {@link META_ITEM_READ_PARAMS}).
 *
 * `meta-list-projection-parity.test.ts` in `@objectstack/runtime` derives the
 * list's read points from the source and holds this set equal to them, so a
 * name the list starts reading reaches it, or the census goes red.
 */
export const META_LIST_QUERY_PARAMS: readonly string[] = Object.freeze([
    'package', 'preview', 'object', 'include', 'id', 'names', 'locale',
]);

/**
 * The bracketed spellings (`param[`…) the list judges with its own located
 * sentence, by the type whose step reads `param`: `package` on every type, at
 * the door's arity step ({@link metaBracketedFilterRefusal}); `id` on `app` and
 * `object` on `view`, [#39612] `form` and [#39708, #40386] every type whose items
 * state their object in their own keys (`metaListServesObjectFilter`, asked of the canonical type), in the chain
 * ({@link refuseBracketedListFilter}).
 * Recognition leaves exactly these to that sentence, which names the one
 * spelling the filter takes; every other bracketed key — `names[]`, `id[]` on a
 * type that reads no `id` — is a name the list does not read, refused here.
 */
function bracketedKeyJudgedByList(metaType: string, key: string): boolean {
    if (key.startsWith('package[')) return true;
    if (metaType === 'app' && key.startsWith('id[')) return true;
    return metaListServesObjectFilter(metaType) && key.startsWith('object[');
}

/**
 * [#29236] THE query decision of the `/meta/:type` list's entry, for both
 * transports, asked before any read of the query:
 *
 *  1. **recognition** — a name outside {@link META_LIST_QUERY_PARAMS}, answered
 *     with the located sentence `refuseUnknownQueryParams` answers
 *     (`unknownQueryParamRefusalMessage`, `./query-allowlist.ts`), so a
 *     misspelt filter is `400`, never the whole list with `200`. A bracketed
 *     spelling the list judges itself ({@link bracketedKeyJudgedByList}) is
 *     left to that sentence;
 *  2. **arity** — {@link metaQueryArityRefusal} for the `list` door, which
 *     unwraps a one-element array IN PLACE;
 *  3. **the value of `?preview=`** ([#42057], {@link metaPreviewValueRefusal}).
 *
 * `metaType` is the FOLDED singular type. `RestServer`'s door writes the
 * answer in the nested `{ error: { code, message } }` its recognition and
 * arity gates write; the runtime dispatcher's twin writes it through
 * `deps.error`, with the same `error.code` and message.
 */
export function metaListQueryRefusal(metaType: string, query: unknown): MetaItemQueryRefusal | undefined {
    return metaListUnknownParamRefusal(metaType, query) ?? metaQueryArityRefusal('list', query)
        ?? metaPreviewValueRefusal(query);
}

/**
 * [#42057] The value of `?preview=` on a door that reads the draft-overlay
 * switch — rule 6 of {@link metaItemQueryRefusal}, rule 3 of
 * {@link metaListQueryRefusal}, and `RestServer`'s list, which asks it right
 * after its arity and bracketed-filter gates. Any value but `draft` (in any
 * case), blank included, is `400 VALIDATION_ERROR` naming the accepted value
 * (`metaPreviewValueRefusalMessage`, `./meta-item-state-value.ts`), never a
 * plain read. ⛔ Ask it after the door's arity rule, which unwraps a
 * one-element array in place.
 */
export function metaPreviewValueRefusal(query: unknown): MetaItemQueryRefusal | undefined {
    if (!query || typeof query !== 'object') return undefined;
    const message = metaPreviewValueRefusalMessage(query as Readonly<Record<string, unknown>>);
    return message === undefined ? undefined : { status: 400, code: 'VALIDATION_ERROR', message, rule: 'preview-value' };
}

/**
 * Rule 1 of {@link metaListQueryRefusal} alone, for `RestServer`'s door, which
 * asks rule 2 through `refuseRepeatedQueryParams` (the gate it has always
 * asked) right after it.
 */
export function metaListUnknownParamRefusal(metaType: string, query: unknown): MetaItemQueryRefusal | undefined {
    if (!query || typeof query !== 'object') return undefined;
    const judged: Record<string, true> = {};
    for (const key of Object.keys(query)) {
        if (!bracketedKeyJudgedByList(metaType, key)) judged[key] = true;
    }
    const message = unknownQueryParamRefusalMessage(judged, META_LIST_QUERY_PARAMS);
    if (message !== undefined) return { status: 400, code: 'VALIDATION_ERROR', message, rule: 'unknown-parameter' };
    if (metaType === 'package' && Object.prototype.hasOwnProperty.call(query, 'names')) {
        return { status: 400, code: 'VALIDATION_ERROR', message: NAMES_ON_PACKAGE_LIST_MESSAGE, rule: 'names-on-package' };
    }
    // [#39708] `?object=` on a type whose items reach no object (no key of
    // them names one, and no item they name reaches one, at any depth), or on
    // the object list, whose items are objects (`META_LIST_OBJECT_FILTER_REFUSED`),
    // and `?id=` on any ruled type but `app`: admitted by the closed set, read
    // by no step, so they answered every item. Refused here, before any read,
    // on both transports, asked of the segment's canonical type. A type whose
    // items reach objects only through other items, or whose object is not on
    // the listed item (`META_LIST_OBJECT_FILTER_UNRULED`), and a type in none
    // of the tables (a plugin-registered type, a segment that is no type), are
    // left as they were.
    return metaListFilterNotServedRefusal(metaType, query);
}

/**
 * [#31490] The closed query-parameter set of `GET /meta/_drafts` (AGENTS.md
 * 〈Route & surface ownership〉 rule 5), measured from both transports' read
 * points: `package` (the scope, read through `metaItemPackageBinding`, the
 * list's own spelling and binding) and `type` (the one metadata type). The door
 * read `?packageId=` and declared no set, so `?package=ID`, the spelling every
 * sibling `/meta` read takes, was dropped and the drafts of every package
 * answered `200`, as was any misspelt name. `packageId` is retired, not
 * aliased: it is refused here like any other name the door does not read.
 */
export const META_DRAFTS_QUERY_PARAMS: readonly string[] = Object.freeze(['package', 'type']);

/**
 * [#31490] Rule 1 of {@link metaDraftsQueryRefusal} alone — RECOGNITION, for
 * `RestServer`'s door, which asks the arity through `refuseRepeatedQueryParams`
 * right after it, as the list door does. A bracketed spelling of one of the
 * door's two filters (`package[`…, `type[`…) is left to
 * {@link metaBracketedFilterRefusal}'s located sentence.
 */
export function metaDraftsUnknownParamRefusal(query: unknown): MetaItemQueryRefusal | undefined {
    if (!query || typeof query !== 'object') return undefined;
    const judged: Record<string, true> = {};
    for (const key of Object.keys(query)) {
        if (!key.startsWith('package[') && !key.startsWith('type[')) judged[key] = true;
    }
    const message = unknownQueryParamRefusalMessage(judged, META_DRAFTS_QUERY_PARAMS);
    return message === undefined
        ? undefined
        : { status: 400, code: 'VALIDATION_ERROR', message, rule: 'unknown-parameter' };
}

/**
 * [#31490] THE query decision of `GET /meta/_drafts`' entry, for the runtime
 * dispatcher's twin: recognition ({@link metaDraftsUnknownParamRefusal}), then
 * the door's arity ({@link metaQueryArityRefusal}), which unwraps a
 * one-element array IN PLACE. Ask it before any read of the query.
 */
export function metaDraftsQueryRefusal(query: unknown): MetaItemQueryRefusal | undefined {
    return metaDraftsUnknownParamRefusal(query) ?? metaQueryArityRefusal('drafts', query);
}

/**
 * [#29236, contract review 6672872746] `?names=` on the `package` list. A
 * `package` list item is keyed by its id (`manifest.id`) and carries no
 * `name`, so a names filter there could never match and would answer `200 []`
 * for every value: the silent zero the list's closed set exists to remove. It
 * is refused instead, on both transports, before any read. Matching packages
 * by id is a different behaviour and not served here.
 */
export const NAMES_ON_PACKAGE_LIST_MESSAGE =
    "Query parameter 'names' is not served on the 'package' list: package items are keyed by id, not by name, "
    + 'so no name could match. The list was not served. Leave the parameter out to list every package you can see.';

/**
 * [#29236, ruling 6580261740 letter A] THE reading of `?names=` on the
 * `/meta/:type` list, for both transports and the chain: ONE comma-separated
 * value (the data routes' spelling of `fields`, `searchFields`, `orderby`),
 * each name trimmed, blanks dropped, repeats folded. Absent, `undefined`: no
 * filter. A value that names no item at all (`?names=`, `?names=,`) is
 * REFUSED — `400 VALIDATION_ERROR`, never read as every item, the #28548 rule
 * the list's other narrowing filters keep — and THROWN, so each transport's own
 * `catch` shapes it, as {@link refuseEmptyListFilter} does.
 *
 * Ask it AFTER {@link metaListQueryRefusal}, which refuses a repeated `names`
 * and unwraps a one-element array, so the value read here is one string. A
 * value that is not a string is no filter this reading knows, so it is read as
 * absent — the decision above never hands one over.
 *
 * A name that matches no item is simply absent from the answer (no `404`): the
 * list answers the items it would answer without the filter, narrowed to these
 * names (`GetMetaItemsRequestSchema.names` in `@objectstack/spec/api`).
 */
export function metaListNames(query: Readonly<Record<string, unknown>> | undefined): readonly string[] | undefined {
    const raw = query?.names;
    if (typeof raw !== 'string') return undefined;
    const names = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
    if (names.length === 0) {
        const err: any = new Error(
            `Query parameter 'names' names no item; got ${JSON.stringify(raw)}. The list was not served: `
            + 'a list of no names is not a filter. Name at least one item, spelled ?names=A,B, or leave the '
            + 'parameter out to list every item you can see.',
        );
        err.status = 400;
        err.code = 'VALIDATION_ERROR';
        err.param = 'names';
        throw err;
    }
    return names;
}

/**
 * One filter an arity door judges for a BRACKETED spelling: the name as the
 * door reads it, what one value of it names, how one value is spelled, what the
 * door serves, and what leaving the parameter out reads. Every field goes into
 * {@link listFilterRefusalMessage}'s one sentence frame.
 */
interface MetaBracketedFilter {
    readonly param: string;
    readonly names: string;
    readonly takes: string;
    readonly served: 'list' | 'tree';
    readonly unscoped: string;
}

const PACKAGE_ID_TAKES = 'one package id, spelled';

/**
 * The single-valued filters each arity door judges for a bracketed spelling, in
 * the order asked: the names these doors read at their entry whose absence
 * WIDENS the answer (no package is every package, no type is every type). The
 * list's `id` and `object` are judged a step later, in the list chain
 * ({@link refuseBracketedListFilter}).
 */
const META_BRACKETED_FILTERS: Readonly<Partial<Record<MetaQueryArityDoor, readonly MetaBracketedFilter[]>>> = Object.freeze({
    list: Object.freeze([
        { param: 'package', names: 'package', takes: `${PACKAGE_ID_TAKES} ?package=ID`, served: 'list', unscoped: 'list across every package' },
    ] as const),
    'book-tree': Object.freeze([
        { param: 'package', names: 'package', takes: `${PACKAGE_ID_TAKES} ?package=ID`, served: 'tree', unscoped: 'read the tree across every package' },
    ] as const),
    drafts: Object.freeze([
        { param: 'package', names: 'package', takes: `${PACKAGE_ID_TAKES} ?package=ID`, served: 'list', unscoped: 'list the drafts of every package' },
        { param: 'type', names: 'metadata type', takes: 'one metadata type, spelled ?type=TYPE', served: 'list', unscoped: 'list the drafts of every type' },
    ] as const),
});

/**
 * The answer of an arity door to a BRACKETED spelling of one of its narrowing
 * filters ({@link META_BRACKETED_FILTERS}): `?package[]=ID` or `?package[0]=ID`
 * on the list, the book tree and `_drafts`, or `?type[]=TYPE` on `_drafts` —
 * any key that opens `param[`. A client that serialises arrays
 * qs-style sends it; every adapter hands the key through as spelled
 * (`readQuery` in `plugin-hono-server`, `readDispatchQuery` in
 * `@objectstack/hono`), so the door, which reads `query[param]`, read no
 * filter, and a caller who named ONE package (or one type) was answered across
 * every package (or type). `400 VALIDATION_ERROR`, rule `bracketed-parameter`,
 * in the list chain's narrowing-filter frame ({@link listFilterRefusalMessage}),
 * naming the key as sent; beside a plain spelling too (two spellings of one
 * filter). Asked at the door's entry, before any read, by both transports:
 * {@link metaQueryArityRefusal} for the dispatcher, after
 * `refuseRepeatedQueryParams` for `RestServer`.
 *
 * Every by-name `/meta` door (the item read, `/layers`, the save, the reset,
 * `/publish`) and the diagnostics sweep already refuse such a key: it is not in
 * their closed set (route rule 5).
 */
export function metaBracketedFilterRefusal(door: MetaQueryArityDoor, query: unknown): MetaItemQueryRefusal | undefined {
    for (const filter of META_BRACKETED_FILTERS[door] ?? []) {
        const key = bracketedKeyOf(query, filter.param);
        if (key === undefined) continue;
        return {
            status: 400,
            code: 'VALIDATION_ERROR',
            message: listFilterRefusalMessage(
                key, filter.names, `the '${filter.param}' filter takes exactly ${filter.takes}`,
                `a bracketed '${filter.param}' key`, filter.served, filter.unscoped,
            ),
            rule: 'bracketed-parameter',
        };
    }
    return undefined;
}

/**
 * [#22877] THE reading of the bundle member selector on every by-name `/meta`
 * door, as the spread each door's protocol request takes: `{ member }` when
 * the caller named one, `{}` when not, which the protocol reads as the
 * canonical member. The VALUE is the protocol's to judge, once, for every
 * transport (`resolveBundleMemberSelector` in `@objectstack/metadata-protocol`):
 * a selector on a type with no members, a blank one or an overlong one is
 * answered there with the located 400. A value that is not a string (an
 * adapter's nested-object parse) is handed over as received, so that one
 * reading refuses it — ⛔ never dropped here, which would answer the canonical
 * member to a request that named something. Recognition of the NAME is each
 * route's closed set; repetition, the multiplicity rule.
 *
 * [#23072] Moved here, unchanged, out of `rest-server.ts`, whose five member
 * doors read it by the same name; the runtime dispatcher's item read reads it
 * too, after {@link metaItemQueryRefusal} (which unwraps a one-element array).
 * [#26699] So does `/layers`, on both transports.
 */
export function metaMemberSelector(query: unknown): { member?: string } {
    const raw = (query as Record<string, unknown> | null | undefined)?.[META_ITEM_MEMBER_PARAM];
    return raw === undefined ? {} : { member: raw as string };
}

// ── The list route's unknown-type refusal ─────────────────────────────────────

/**
 * [#9488] Refuse a `GET /meta/:type` LIST whose `:type` segment names no
 * metadata type — the read half of the verdict the WRITE door has enforced
 * since #8421.
 *
 * ## The disagreement this closes
 *
 * `PUT /api/v1/meta/totally_invented_type/x` answers `400` /
 * `INVALID_REQUEST` / *"'totally_invented_type' is not a metadata type"*
 * (`refuseUnmintableMetaType` in `@objectstack/metadata-protocol`), while
 * `GET /api/v1/meta/totally_invented_type` answered `200
 * {"items":[]}` — so the two doors disagreed about which type names exist.
 * A 200-with-an-empty-collection is indistinguishable from "this type
 * exists and holds nothing", which is the same trap
 * `GET /meta/app?id=<unknown>` was filed for: a typo'd or renamed type
 * reads as an empty surface rather than as a mistake.
 *
 * ## Why the static verdict alone is NOT the rule here
 *
 * #8421 considered and REJECTED raising `unrecognisedMetaTypeRefusal` on
 * the read entries, for a reason that is still true: the live type set
 * legitimately holds keys the static contract does not. An ordinary
 * `registerApp` puts `data`, `kind`, `package` and `policy` into
 * `SchemaRegistry`, `GET /api/v1/meta/types` enumerates exactly that set,
 * and a plugin's own type enters the live set as a side effect of
 * registering items of it (`content/docs/plugins/adding-a-metadata-type.mdx`:
 * *"A third-party package's type instead enters the live set as a side
 * effect of registering items of that type"*). Refusing on the static
 * verdict alone would answer `400` for types this same service advertises
 * — trading one declared-≠-served gap for another, which is the objection
 * verbatim.
 *
 * So the rule is the UNION of the two authorities the platform already
 * has, and neither is restated here: the static spelling contract
 * (`unrecognisedMetaTypeRefusal`, the predicate the write door consults)
 * and the live listing (`getMetaTypes`, the one `GET /meta/types` serves).
 * A name in neither is a name nothing can serve, which is exactly the
 * population this card is about. ⛔ Do not hand-write a list of type names
 * here — both halves are derived (Prime Directive #8).
 *
 * ## Order, cost, and the failure mode
 *
 * The static verdict runs FIRST and is silent for all 68 accepted
 * spellings, so an ordinary list request pays nothing at all; the live
 * probe is reached only by a request already headed for a refusal. That is
 * the same shape the write door uses (static verdict, then
 * `metaTypeNamespaceExists`), for the same reason.
 *
 * It fails OPEN. A host whose protocol carries no `getMetaTypes`, or whose
 * listing cannot be read, keeps today's answer rather than earning a
 * refusal — inventing "no such type" from an unreachable authority would
 * be an existence claim stated while the authority was unreachable, the
 * very thing `metaTypeNamespaceExists` refuses to do in the write door.
 * The cost is that the defect survives an outage; the alternative is
 * refusing a type that does exist.
 *
 * ## Scope — deliberately the LIST door only
 *
 * ⛔ Not the compound arity. `/meta/lead/views/all_leads` carries an OBJECT
 * name in the `:type` segment, which no static contract can enumerate;
 * that is exemption 1 of the write door and it is honoured here by simply
 * not being this route. ⛔ Not the single-item doors: measured on this
 * branch, `GET /meta/<invented>/x` already answers `404
 * RESOURCE_NOT_FOUND` and the `/references`, `/layers`, `/history`,
 * `/audit`, `/diff`, `/published` limbs already answer `501
 * NOT_IMPLEMENTED` — all distinguishable from a served answer, so none of
 * them carries this defect.
 *
 * ## Both transports
 *
 * [#20408] Moved here, unchanged, out of `RestServer`: the runtime
 * dispatcher's `/meta` list branch asks it too, at the same point — before any
 * listing work — so a dispatcher-only host refuses the segments `RestServer`
 * refuses instead of answering `200 {"items":[]}`. A dispatcher host whose
 * protocol has no `getMetaTypes` keeps its answer (fail-open, above).
 *
 * @returns nothing; THROWS the refusal, so each transport's own `catch`
 *          shapes it (`RestServer`'s `handleRouteError`, the dispatcher's
 *          `errorFromThrown`) and the wire body is byte-identical to the
 *          write door's for the same condition. A hand-built body would
 *          author a second dialect for one condition and would tick
 *          `rest-server.ts`'s `check:route-envelope` dialect ratchets UP.
 */
export async function refuseUnknownMetaListType(p: unknown, urlType: unknown): Promise<void> {
    if (typeof urlType !== 'string' || urlType.length === 0) return;
    const unrecognised = unrecognisedMetaTypeRefusal(urlType);
    if (!unrecognised) return;
    if (await metaTypeIsLive(p, urlType)) return;
    const err: any = new Error(
        `[invalid_request] '${unrecognised.type}' is not a metadata type. The platform declares `
        + `no such type and this deployment has registered no items under it, so an empty `
        + `collection here would be indistinguishable from a type that exists and holds `
        + `nothing. GET /api/v1/meta/types lists the types this deployment carries.`,
    );
    err.code = 'INVALID_REQUEST';
    err.status = 400;
    throw err;
}

/**
 * [#9488] Does this deployment's LIVE type set carry this `/meta/:type`
 * segment? The second half of {@link refuseUnknownMetaListType}'s union.
 *
 * Reads the same accessor `GET /meta/types` serves, and tolerates both
 * shapes it is known to arrive in — the protocol's `{ types, entries }`
 * and the bare `string[]` older hosts and stubs return. Both sides of the
 * comparison are folded through `canonicalMetaUrlType`, the platform's own
 * spelling fold, so a registry storing the plural and a URL carrying the
 * singular still meet; nothing about spelling is re-derived here.
 *
 * `getMetaTypes` is called optionally on purpose: `RestServer`'s own
 * `getMetaItems` call sites are too, because a host may occupy the protocol
 * slot with an object that does not implement the whole surface.
 *
 * Returns `true` — "cannot disprove, so do not refuse" — for every
 * unreadable outcome: no accessor, a rejected call, or a listing in a
 * shape this cannot read. See the caller's doc for why that direction.
 */
async function metaTypeIsLive(p: unknown, urlType: string): Promise<boolean> {
    let listing: unknown;
    try {
        listing = await (p as any)?.getMetaTypes?.();
    } catch {
        return true;
    }
    const types: unknown = Array.isArray(listing)
        ? listing
        : (listing && typeof listing === 'object' && Array.isArray((listing as any).types))
            ? (listing as any).types
            : null;
    if (!Array.isArray(types)) return true;
    const wanted = canonicalMetaUrlType(urlType);
    return types.some((t: unknown) => typeof t === 'string'
        && (t === urlType || canonicalMetaUrlType(t) === wanted));
}

// ── The list route's locale and translation ───────────────────────────────────

/** The two request members a locale is read from — each transport hands in its own. */
export interface MetaRequestHttp {
    /** A `Headers`-like (`get`) or a plain header record. */
    readonly headers?: unknown;
    readonly query?: Readonly<Record<string, unknown>>;
}

/**
 * [#20320] The request's locale, as every `/meta` answer reads it: the
 * highest-priority `Accept-Language` tag, then a `?locale=` query parameter,
 * then — when an i18n service is handed in — that service's default locale.
 * `undefined` when no preference is expressed (the caller then serves
 * untranslated metadata).
 *
 * Moved here, unchanged, from `RestServer.extractLocale` (which now
 * delegates), so the runtime dispatcher reads the same locale from the same
 * request instead of a second parse.
 */
export function metaRequestLocale(http: MetaRequestHttp | undefined, i18n?: unknown): string | undefined {
    const headers: any = http?.headers;
    let header: string | undefined;
    if (headers) {
        header = typeof headers.get === 'function'
            ? headers.get('accept-language') ?? undefined
            : headers['accept-language'] ?? headers['Accept-Language'];
    }
    // Shared parse — the dispatcher's execution context resolves the same
    // header the same way, so a message and the labels around it can't
    // disagree (#3957).
    const preferred = preferredLocaleFromHeader(header);
    if (preferred) return preferred;
    // [#6877] The `typeof` guard sends a repeated `?locale=` to the i18n
    // default rather than into the array arm. A guard, not the refusal gate:
    // this helper is shared by ~10 routes and has no `res`, and the
    // parameter's worst case is falling back to the default locale.
    const queryLocale = http?.query?.locale;
    if (typeof queryLocale === 'string' && queryLocale.length > 0) return queryLocale;
    const service: any = i18n;
    if (service && typeof service.getDefaultLocale === 'function') {
        const def = service.getDefaultLocale();
        if (typeof def === 'string' && def.length > 0) return def;
    }
    return undefined;
}

/**
 * [#3786] Is `type` (the canonical singular) one `translateMetadataDocument`
 * localizes? Derived from `TRANSLATABLE_METADATA_TYPES` in
 * `@objectstack/spec/system`, the set that is itself derived from the
 * translator table — so there is no second list to forget.
 *
 * Resolved lazily and memoised, so `@objectstack/spec/system`'s translators
 * stay off the module-init path: the same `await import` the translate
 * helpers perform, and a module-cache hit after the first call.
 */
let translatableMetaTypes: ReadonlySet<string> | undefined;
export async function isTranslatableMetaType(type: string): Promise<boolean> {
    if (!translatableMetaTypes) {
        ({ TRANSLATABLE_METADATA_TYPES: translatableMetaTypes } = await import('@objectstack/spec/system'));
    }
    return translatableMetaTypes.has(type);
}

/**
 * [#34993] The sentence a translation fault is said in, on every door that
 * says one: the i18n service resolved, but its translations could not be read.
 *
 * [#35707] A fixed sentence, the platform's client-facing failure text: the
 * caught error is never quoted to the caller. Its text goes to the server
 * log alone ({@link translationBundleOf}).
 */
export const META_TRANSLATION_FAULT_WARNING =
    'The translations could not be read, so labels and descriptions are served untranslated.';

/**
 * Build a `TranslationBundle` (`Record<locale, TranslationData>`) from an
 * `II18nService` instance. `undefined` when no locales are registered, so
 * callers can avoid translation work. (`RestServer.buildTranslationBundle`
 * delegates here.)
 *
 * [#34993] A service whose `getLocales` or `getTranslations` throws is a
 * translation fault, not a failed read: the answer is `undefined` (the text is
 * served untranslated, as with no bundle), the server log says so at `warn`
 * (a functional degradation), and `reportFault` hands the same sentence
 * ({@link META_TRANSLATION_FAULT_WARNING}) to a door that carries a warning on
 * its answer. One locale failing fails the whole bundle, so an answer never
 * mixes the locales that read with the fallback for the one that did not.
 */
export function translationBundleOf(i18n: unknown, reportFault?: (warning: string) => void): any | undefined {
    return metaTranslationBundlesOf(i18n, undefined, reportFault)?.declared;
}

/** The two catalogs a metadata read translates from: {@link metaTranslationBundlesOf}. */
interface MetaTranslationBundles {
    /** The languages the service reports (`getLocales()`), and no other: a package that declares `i18n` reads these. */
    readonly declared: any;
    /** Those, plus the platform language the reader asked for when the service holds it: every other item, and the platform's own text. */
    readonly platform: any;
}

/**
 * [#47374] {@link translationBundleOf}'s catalog, and the same one with the
 * reader's PLATFORM language added.
 *
 * `getLocales()` answers the languages the project declares
 * (`i18n.supportedLocales`), and that declaration is about the project's own
 * content. The platform's apps, objects and metadata forms ship translations
 * in every language of the platform locale table, the service holds them, and
 * the Console offers those languages to everyone. Read from the declared
 * languages alone, a person who picked Arabic in a project that declares
 * Chinese and English got the platform's menus in English.
 *
 * The declared catalog stays apart so that a package that declares `i18n`
 * keeps its declaration: a translation it ships in a language it left out is
 * not served for its items ({@link itemBundleOf}).
 */
function metaTranslationBundlesOf(
    i18n: unknown,
    locale: string | undefined,
    reportFault?: (warning: string) => void,
): MetaTranslationBundles | undefined {
    const service: any = i18n;
    if (!service || typeof service.getLocales !== 'function' || typeof service.getTranslations !== 'function') {
        return undefined;
    }
    const declared: Record<string, any> = {};
    let platform = declared;
    try {
        const locales: string[] = service.getLocales();
        if (!locales.length) return undefined;
        for (const code of locales) {
            const data = service.getTranslations(code);
            if (data && typeof data === 'object') declared[code] = data;
        }
        const tag = locale === undefined ? undefined : resolveLocaleAmong(locale, PLATFORM_LOCALE_TAGS);
        if (tag !== undefined && !locales.some((code) => platformLocaleTagOf(code) === tag)) {
            const data = service.getTranslations(tag);
            if (data && typeof data === 'object' && Object.keys(data).length > 0) platform = { ...declared, [tag]: data };
        }
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logWarn(`[meta] The translations could not be read (${reason}), so labels and descriptions are served untranslated.`);
        reportFault?.(META_TRANSLATION_FAULT_WARNING);
        return undefined;
    }
    return Object.keys(platform).length ? { declared, platform } : undefined;
}

/**
 * [#47374] The catalog an item is translated from: the declared languages when
 * the package that owns it declares `i18n`, else the reader's platform language
 * too. The question is {@link metaItemTranslateOptions}'s own
 * (`readsOwnLanguageOnly`, `@objectstack/spec/system`), so an item's catalog
 * and its options cannot come from different owners.
 */
function itemBundleOf(
    i18n: unknown,
    bundles: MetaTranslationBundles | undefined,
    packagedBase: unknown,
    item: unknown,
): any | undefined {
    if (bundles === undefined) return undefined;
    return readsOwnLanguageOnly(i18n as ItemTranslationI18n, itemOwnerPackageId(packagedBase, item))
        ? bundles.platform
        : bundles.declared;
}

/**
 * [#14882 · #15711 · #33634] The `ResolveOptions` every metadata-document
 * translation hands `@objectstack/spec/system`: the request's locale, the
 * deployment's DECLARED fallback chain (`getFallbackLocale()`) and the
 * language its labels are authored in — the declared `sourceLocale`
 * (`getSourceLocale()`), else its DEFAULT locale (`getDefaultLocale()`), as
 * `ResolveOptions.defaultLocale`. All three are feature-detected (optional on
 * `II18nService`): a service that declares none gets none — the serving
 * layer threads a declaration, it never invents one.
 *
 * [#43800] For the metadata-TYPE listing alone, the platform's own text. An
 * ITEM's options are {@link metaItemTranslateOptions}.
 *
 * [#36466] `locale` is the request's tag NEGOTIATED against the locales the
 * service holds ({@link negotiatedTranslationLocale}), the tag the server-side
 * readers hand the same translators (objectql's `negotiatedMessageLocale`,
 * plugin-approvals' `negotiatedReaderLocale`). Handed the raw tag, an `en-US`
 * request in a deployment authored in `en` that holds an `en` pack was not the
 * authored language, walked the chain to the default locale and read `客户`
 * where those readers name the same object `Account`.
 */
export function metaTranslateOptions(i18n: unknown, locale: string): ResolveOptions {
    return deploymentTranslateOptions(i18n as ItemTranslationI18n, negotiatedTranslationLocale(i18n, locale));
}

/**
 * [#43800] {@link metaTranslateOptions} for one metadata ITEM, by the package
 * that owns it: the deployment's chain when that package declares `i18n`, the
 * request's locale alone, then the authored text, when it declares none
 * (`itemTranslateOptions`, `@objectstack/spec/system`, the rule every reader
 * asks). `packagedBase` is named first, so a customization of a package's item
 * is that package's item still.
 */
export function metaItemTranslateOptions(
    i18n: unknown,
    locale: string,
    packagedBase: unknown,
    item: unknown,
): ResolveOptions {
    return itemTranslateOptions(
        i18n as ItemTranslationI18n,
        negotiatedTranslationLocale(i18n, locale),
        itemOwnerPackageId(packagedBase, item),
    );
}

/**
 * [#36466] The locale `service` can ANSWER in, for the tag the request asked
 * for: `resolveBundleLocale` (`@objectstack/spec/system`, the platform's one
 * locale ladder) over what `getLocales()` reports — the question objectql's
 * `negotiatedMessageLocale` and plugin-approvals' `negotiatedReaderLocale` ask,
 * over the same set. ⛔ No rule of its own: neither of those is reachable from
 * this package without a new export, so only the offered-set plumbing is
 * repeated here.
 *
 * The requested tag passes through untouched when there is nothing to
 * negotiate against (no service, no `getLocales`, a throwing, empty or
 * non-array answer, or no match), so a request for a locale the deployment
 * holds no pack for still walks the declared chain to the default locale.
 *
 * [#47374] It passes through too when it names one platform language and the
 * match another: `zh-Hant` in a project that declares `zh-Hans`. The ladder
 * still finds the project's Simplified text for it, and the platform's own
 * text and columns answer in Traditional Chinese.
 */
function negotiatedTranslationLocale(service: any, requested: string): string {
    if (!service || typeof service.getLocales !== 'function') return requested;
    let available: unknown;
    try {
        available = service.getLocales();
    } catch {
        // `translationBundleOf` reports the same fault; the request's tag stands.
        return requested;
    }
    if (!Array.isArray(available) || available.length === 0) return requested;
    const offered: Record<string, true> = {};
    for (const code of available) {
        if (typeof code === 'string' && code.length > 0) offered[code] = true;
    }
    const negotiated = resolveBundleLocale(offered, requested) ?? requested;
    const tag = platformLocaleTagOf(requested);
    return tag !== undefined && platformLocaleTagOf(negotiated) !== tag ? requested : negotiated;
}

/**
 * [#8284 · #20730] Which protocol accessor answers the packaged (code-layer)
 * base of each metadata type — the ONE table {@link packagedObjectBaseOf}
 * reads, and the one membership test that decides whether a translation
 * resolves the protocol at all. A type absent here has no packaged base the
 * serving layer can hand the translator, and its catalog applies unchanged.
 *
 * The rule the base feeds is ADR-0029 D9.2a's — an explicit override beats a
 * packaged default, decided by comparison against the PACKAGED declaration
 * (`@objectstack/spec/system` owns the comparison; this table only hands it
 * the value it cannot see). The rows, one per protocol accessor:
 *
 *  - `object` — a code `objectExtensions` scalar or a tenant rename folds onto
 *    the owner's declaration (`getPackagedObjectBase`, pre-fold);
 *  - `dashboard`, `view` and `report` — ADR-0126 Regime O: a packaged item
 *    is overlay-editable, and a published org overlay is what every read
 *    serves (`getPackagedDashboardBase`, `getPackagedViewBase`,
 *    `getPackagedReportBase`). A view is looked up by the served item's
 *    registry name, the qualified `<object>.<viewKey>` — never the bare key
 *    the catalog addresses it by under its object;
 *  - [#30062] `page`, `dataset`, `app` and `book` — sealed (no org overlay,
 *    ADR-0131 D6), but a `.custom` pair's declared override replaces the
 *    base's item on every read (ADR-0146 D2), so the served document can
 *    differ from the one the catalog translates (`getPackagedPageBase`,
 *    `getPackagedDatasetBase`, `getPackagedAppBase`, `getPackagedBookBase`);
 *    an import `mapping` is an ADR-0146 D2 listed overridable type as well
 *    (`getPackagedMappingBase`).
 *    The label order the base feeds is ruling record 6631250894's: a
 *    translation in the pair ({@link pairTranslationBundleOf}), then the
 *    override's own label, then the base's translation.
 *
 * The one translatable type without a row, `action`, has no packaged-base
 * accessor: its override waits for ADR-0146 D9's conditions, so no read serves
 * one over a packaged action.
 *
 * ⛔ One table, never a second resolver beside it: a type that gains a
 * packaged-base accessor on the protocol adds its row here.
 */
const PACKAGED_BASE_ACCESSORS: ReadonlyMap<string, string> = new Map<string, string>([
    ['object', 'getPackagedObjectBase'],
    ['dashboard', 'getPackagedDashboardBase'],
    ['view', 'getPackagedViewBase'],
    ['report', 'getPackagedReportBase'],
    ['page', 'getPackagedPageBase'],
    ['dataset', 'getPackagedDatasetBase'],
    ['app', 'getPackagedAppBase'],
    ['book', 'getPackagedBookBase'],
    ['mapping', 'getPackagedMappingBase'],
    // [ADR-0159, ADR-0029 D9.2a] A `form` override's own changed text outranks
    // its base's catalog. [ADR-0159 D7] The base is an authored `form` item:
    // since protocol 19 `getPackagedFormBase` answers no projection of a view.
    ['form', 'getPackagedFormBase'],
]);

/**
 * [#8284 · #20730] The packaged (code-layer) base declaration of one served
 * metadata document, for `translateMetadataDocument`'s `packagedBase` — the
 * per-type resolver over {@link PACKAGED_BASE_ACCESSORS}: an `object` answers
 * `getPackagedObjectBase(name)`, a `dashboard` `getPackagedDashboardBase(name)`,
 * a `view` `getPackagedViewBase(name)`, a `report`
 * `getPackagedReportBase(name)`, and [#30062] a `page`, `dataset`, `app`,
 * `book` or `mapping` its own `getPackaged<Type>Base(name)`.
 *
 * `undefined` on every uncertainty — a type with no row, an empty name, a
 * protocol without the accessor (they are server-only extensions, so
 * feature-detected), an accessor that throws — which the spec-side rule reads
 * as "no baseline known" and answers with the catalog, as before the base
 * existed. `RestServer.packagedObjectBase`, whose docblock carries the object
 * rule, delegates here.
 */
export function packagedObjectBaseOf(protocol: unknown, type: string, name: unknown): unknown {
    const accessor = PACKAGED_BASE_ACCESSORS.get(type);
    if (accessor === undefined) return undefined;
    if (typeof name !== 'string' || name === '') return undefined;
    const p: any = protocol;
    if (!p || typeof p[accessor] !== 'function') return undefined;
    try {
        return p[accessor](name);
    } catch {
        return undefined;
    }
}

/**
 * [#30062, ADR-0146 D2] The translations a served document's `.custom` pair
 * ships itself, for `translateMetadataDocument`'s `pairBundle` — or
 * `undefined` when the document is not a pair's declared override.
 *
 * Two protocol questions, both the protocol's to answer:
 * `servedOverrideBaseOf(type, document)` — is this served document the
 * declared override of a base, and of which (read off the envelope the read
 * stamped on it); then `getPairTranslationBundle(base)` — that base's pair's
 * own `translation` rows, locale-keyed. The deployment catalog cannot answer
 * the second: it is every package's translations deep-merged, ids dropped.
 *
 * `undefined` on every uncertainty, {@link packagedObjectBaseOf}'s rule: a
 * protocol without the accessors (server-only, feature-detected), an accessor
 * that throws or rejects. The translator reads `undefined` as before the option
 * existed: a string the override changed keeps its own text.
 *
 * `memo` is one read's cache, by base: a list serves many overrides of one
 * base, and their pair's translations are read once.
 */
export async function pairTranslationBundleOf(
    protocol: unknown,
    type: string,
    document: unknown,
    memo?: Map<string, Promise<unknown>>,
): Promise<unknown> {
    const p: any = protocol;
    if (!p || typeof p.servedOverrideBaseOf !== 'function' || typeof p.getPairTranslationBundle !== 'function') {
        return undefined;
    }
    let base: unknown;
    try {
        base = p.servedOverrideBaseOf(type, document);
    } catch {
        return undefined;
    }
    return pairTranslationBundleOfBase(p, base, memo);
}

/**
 * `getPairTranslationBundle(base)` on `protocol`, read once per base through
 * `memo` — {@link pairTranslationBundleOf}'s second question, also asked by
 * {@link withoutStaleObjectPlural} for the base an object's owner ships in.
 * `undefined` on every uncertainty, {@link pairTranslationBundleOf}'s rule.
 */
function pairTranslationBundleOfBase(
    protocol: unknown,
    base: unknown,
    memo?: Map<string, Promise<unknown>>,
): Promise<unknown> {
    const p: any = protocol;
    if (typeof base !== 'string' || base === '') return Promise.resolve(undefined);
    if (!p || typeof p.getPairTranslationBundle !== 'function') return Promise.resolve(undefined);
    let pending = memo?.get(base);
    if (pending === undefined) {
        pending = Promise.resolve()
            .then(() => p.getPairTranslationBundle(base))
            .catch(() => undefined);
        memo?.set(base, pending);
    }
    return pending;
}

/**
 * [#33952, ADR-0146 D10] The translations each CODE package that patches a
 * served object's fields ships itself, for `translateMetadataDocument`'s
 * `patchBundles` — or `undefined` when no such package translates anything,
 * or the type is not `object` (only an object carries `fieldPatches`).
 *
 * Two protocol questions, both the protocol's to answer:
 * `getPackagedFieldPatchBases(name)` — which code packages patch this
 * object's fields, each with the packaged base as that package patches it,
 * highest precedence first (read off the registry's contributors; nothing is
 * stamped on the served document, ADR-0029 D9.2a); then, per package,
 * `getPackageTranslationBundle(packageId)` — that package's own translations.
 * The deployment catalog cannot answer the second: it is every package's
 * translations deep-merged, ids dropped, so a dependent's translation of its
 * patch and the owner's of the text it replaced share one key. The translator
 * decides which entry, if any, wrote a served slot (ruling 6942920667: the
 * pair's translation, then the patching package's, then the served text).
 *
 * `undefined` on every uncertainty, {@link pairTranslationBundleOf}'s rule: a
 * protocol without the accessors (server-only, feature-detected), an accessor
 * that throws or rejects. A package that ships no translation adds no entry:
 * its entry would read nothing. `memo` is one read's cache, by package id: a
 * list serves many objects one package patches, and its translations are read
 * once.
 */
export async function patchTranslationBundlesOf(
    protocol: unknown,
    type: string,
    name: unknown,
    memo?: Map<string, Promise<unknown>>,
): Promise<Array<{ patchedBase: unknown; bundle: unknown }> | undefined> {
    if (type !== 'object' || typeof name !== 'string' || name === '') return undefined;
    const p: any = protocol;
    if (!p || typeof p.getPackagedFieldPatchBases !== 'function' || typeof p.getPackageTranslationBundle !== 'function') {
        return undefined;
    }
    let entries: unknown;
    try {
        entries = p.getPackagedFieldPatchBases(name);
    } catch {
        return undefined;
    }
    if (!Array.isArray(entries) || entries.length === 0) return undefined;
    const out: Array<{ patchedBase: unknown; bundle: unknown }> = [];
    for (const entry of entries) {
        const packageId = entry && typeof entry === 'object' ? (entry as { packageId?: unknown }).packageId : undefined;
        if (typeof packageId !== 'string' || packageId === '') continue;
        let pending = memo?.get(packageId);
        if (pending === undefined) {
            pending = Promise.resolve()
                .then(() => p.getPackageTranslationBundle(packageId))
                .catch(() => undefined);
            memo?.set(packageId, pending);
        }
        const bundle = await pending;
        if (bundle === undefined || bundle === null) continue;
        out.push({ patchedBase: (entry as { base?: unknown }).base, bundle });
    }
    return out.length > 0 ? out : undefined;
}

/**
 * [#37622, ADR-0146 D10] The record-page tab titles the paired `.custom`
 * package translates for object `name`, for `translateMetadataDocument`'s
 * `pairBundle` — or `undefined`.
 *
 * An object is extended, never replaced, so {@link pairTranslationBundleOf}
 * answers none for it (`servedOverrideBaseOf`, D10), and a tab title the pair's
 * arrangement (`objectExtensions[].relatedLists`) sets or changes diverges from
 * the packaged base it is judged against: without the pair's catalog such a
 * title read nothing and kept its own text, though `os validate` accepts the
 * key that translates it. The pair is the one the object's packaged base
 * ships in (`packagedBase._packageId`, the base
 * {@link withoutStaleObjectPlural} reads it for), its translations are read
 * through the same `memo`, and only their
 * `objects.<name>._relatedLists` subtree is handed on, per locale: every other
 * string of the object keeps the ranking it has without a pair (D10), and an
 * empty answer is `undefined`, never a catalog that answers nothing.
 *
 * The pair is asked only when `served` carries a tab title that diverges from
 * the packaged base ({@link hasRelatedListTitleOffBase}), the one case its
 * catalog decides: a title equal to the base's reads the deployment catalog,
 * which already holds the pair's share. So an object list whose tab titles no
 * arrangement changed pays no translation read (ADR-0090 D10's statement
 * budget, `mcp-list-objects-statements.pin.test.ts` in `@objectstack/runtime`).
 */
async function objectPairRelatedListsBundleOf(
    protocol: unknown,
    type: string,
    served: unknown,
    packagedBase: unknown,
    memo?: Map<string, Promise<unknown>>,
): Promise<unknown> {
    const name = (served as Record<string, unknown> | null | undefined)?.name;
    if (type !== 'object' || typeof name !== 'string' || name === '') return undefined;
    if (!packagedBase || typeof packagedBase !== 'object') return undefined;
    if (!hasRelatedListTitleOffBase(served, packagedBase as Record<string, unknown>)) return undefined;
    const base = (packagedBase as Record<string, unknown>)._packageId;
    const pair = await pairTranslationBundleOfBase(protocol, base, memo);
    if (!pair || typeof pair !== 'object') return undefined;
    const slice: Record<string, unknown> = {};
    for (const [locale, data] of Object.entries(pair as Record<string, unknown>)) {
        const lists = (data as any)?.objects?.[name]?._relatedLists;
        if (!lists || typeof lists !== 'object' || Array.isArray(lists) || Object.keys(lists).length === 0) continue;
        slice[locale] = { objects: { [name]: { _relatedLists: lists } } };
    }
    return Object.keys(slice).length > 0 ? slice : undefined;
}

/**
 * Whether `served` carries an object-form `relatedLists` entry whose non-empty
 * `label` the packaged base's entry for the same `list` does not carry — the
 * divergence `translateObjectRelatedLists` (`@objectstack/spec/system`) judges
 * a title by, where an entry the base does not name counts as diverged.
 */
function hasRelatedListTitleOffBase(served: unknown, packagedBase: Record<string, unknown>): boolean {
    const lists = (served as Record<string, unknown> | null | undefined)?.relatedLists;
    if (!Array.isArray(lists)) return false;
    const baseLabels = new Map<string, unknown>();
    for (const raw of Array.isArray(packagedBase.relatedLists) ? packagedBase.relatedLists : []) {
        if (raw && typeof raw === 'object' && typeof (raw as any).list === 'string' && !baseLabels.has((raw as any).list)) {
            baseLabels.set((raw as any).list, (raw as any).label);
        }
    }
    return lists.some((raw) => {
        if (!raw || typeof raw !== 'object') return false;
        const { list, label } = raw as Record<string, unknown>;
        return typeof list === 'string' && list !== '' && typeof label === 'string' && label !== ''
            && baseLabels.get(list) !== label;
    });
}

/** A non-empty string, or `undefined`. */
function nonEmptyText(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * [#30391] `translated` — what the object translator answered for the served
 * object `input` — without a plural the catalog made up for a renamed object.
 *
 * An object extension that renames `label` and declares no `pluralLabel` is
 * served without one (the fold takes the plural of the old label off,
 * `mergeObjectDefinitions` in `@objectstack/objectql`). The translator answers
 * a missing `pluralLabel` with the catalog's `objects.NAME.pluralLabel`, and
 * that entry is the base package's translation of the plural the extension
 * left behind: it names the old label. So where `input` carries no plural, the
 * packaged base declares one, and `input`'s `label` diverged from the packaged
 * one, the catalog's plural is not served. In its place, the ruled order
 * (ruling record 6631250894: a translation in the pair, then the override's
 * own text, then the base's translation): the base's pair's own translation of
 * the plural when it ships one, read through the same translator over the
 * pair's bundle alone; otherwise what `input` carries, which is no plural —
 * what an object that declares no `pluralLabel` is served.
 *
 * An object served WITH a plural (an extension that sets one, a tenant rename
 * that kept one) and an object whose label is the packaged one are served
 * unchanged, as is every object with no packaged base. Returns `translated`
 * itself when nothing changes; the pair is read only when the rule applies.
 */
async function withoutStaleObjectPlural(
    protocol: unknown,
    input: Record<string, unknown>,
    translated: Record<string, unknown>,
    packagedBase: unknown,
    translateOptions: ResolveOptions,
    memo?: Map<string, Promise<unknown>>,
): Promise<Record<string, unknown>> {
    if (nonEmptyText(input.pluralLabel) !== undefined) return translated;
    const packaged = packagedBase && typeof packagedBase === 'object' ? packagedBase as Record<string, unknown> : undefined;
    if (!packaged || nonEmptyText(packaged.pluralLabel) === undefined) return translated;
    const label = nonEmptyText(input.label);
    if (label === undefined || label === packaged.label) return translated;
    const pairBundle = await pairTranslationBundleOfBase(protocol, packaged._packageId, memo);
    let pairPlural: string | undefined;
    if (pairBundle !== undefined && typeof input.name === 'string') {
        const { translateMetadataDocument } = await import('@objectstack/spec/system');
        const read = translateMetadataDocument('object', { name: input.name } as any, pairBundle as any, translateOptions as any);
        pairPlural = nonEmptyText((read as Record<string, unknown> | undefined)?.pluralLabel);
    }
    if (pairPlural !== undefined) {
        return translated.pluralLabel === pairPlural ? translated : { ...translated, pluralLabel: pairPlural };
    }
    if (!('pluralLabel' in input)) {
        if (!('pluralLabel' in translated)) return translated;
        const served: Record<string, unknown> = { ...translated };
        delete served.pluralLabel;
        return served;
    }
    return translated.pluralLabel === input.pluralLabel ? translated : { ...translated, pluralLabel: input.pluralLabel };
}

/** How a transport reaches what the list translation reads. */
export interface MetaListTranslationSources {
    /** This request's i18n service, or `undefined` when the deployment has none. */
    resolveI18nService(): Promise<unknown>;
    /**
     * This request's protocol, for the packaged base of an object, dashboard,
     * view, report, page, dataset, app or book ({@link packagedObjectBaseOf})
     * and a declared override's pair translations
     * ({@link pairTranslationBundleOf}); `undefined` when unreachable.
     */
    resolveProtocol(): Promise<unknown>;
    /**
     * This request's locale ({@link metaRequestLocale} over the transport's own
     * request) — with the i18n service handed in, its default locale is the
     * last fallback; without it, only the request's own preference counts.
     */
    requestLocale(i18n?: unknown): string | undefined;
    /**
     * [#34993] Told the sentence of a translation fault ({@link translationBundleOf}),
     * for a door that says it on its answer. Optional: the server log says it either way.
     */
    reportTranslationFault?(warning: string): void;
}

/**
 * The `/meta/types` listing in the request's locale: each entry's type label
 * and description, its `form` labels, its `list` headers and its JSON Schema
 * titles, all through the `metadataForms.<type>` group of the bundle.
 *
 * The one translation both doors run (objectstack#36886): `RestServer`'s
 * `GET /meta/types` and the runtime dispatcher's `GET /metadata/types`, so a
 * reader gets the same words whichever door their host serves.
 *
 * No bundle or no locale answers the listing as it came; an entry is never
 * rewritten in place.
 */
export async function translateMetaTypesListing(
    sources: Pick<MetaListTranslationSources, 'resolveI18nService' | 'requestLocale' | 'reportTranslationFault'>,
    payload: unknown,
): Promise<unknown> {
    const listing: any = payload;
    if (!listing || typeof listing !== 'object' || !Array.isArray(listing.entries)) return payload;
    const i18n = await sources.resolveI18nService();
    const locale = sources.requestLocale(i18n);
    // The platform's own text: read in the reader's language, declared or not.
    const bundle = metaTranslationBundlesOf(i18n, locale, (warning) => sources.reportTranslationFault?.(warning))?.platform;
    if (!bundle) return payload;
    if (!locale) return payload;
    const {
        resolveMetadataTypeLabel,
        resolveMetadataTypeDescription,
        resolveMetadataFormLabels,
        resolveMetadataFormSchemaTitles,
        resolveMetadataListLabels,
    } = await import('@objectstack/spec/system');
    const opts = metaTranslateOptions(i18n, locale);
    const entries = listing.entries.map((entry: any) => {
        if (!entry || typeof entry !== 'object' || typeof entry.type !== 'string') return entry;
        const next: any = { ...entry };
        next.label = resolveMetadataTypeLabel(bundle, entry.type, entry.label ?? entry.type, opts);
        const desc = resolveMetadataTypeDescription(bundle, entry.type, entry.description, opts);
        if (desc !== undefined) next.description = desc;
        if (entry.form) next.form = resolveMetadataFormLabels(entry.form, entry.type, bundle, opts);
        if (entry.list) next.list = resolveMetadataListLabels(entry.list, entry.type, bundle, opts);
        if (entry.schema && typeof entry.schema === 'object') {
            next.schema = resolveMetadataFormSchemaTitles(entry.schema, entry.type, bundle, opts);
        }
        return next;
    });
    return { ...listing, entries };
}

/**
 * [#20320] Translate a metadata LIST — a bare array or the
 * `{ type, items }` envelope, answered in the shape it came in — for the
 * request's locale. `metaType` is the canonical singular (the caller folds its
 * URL segment once): `TRANSLATABLE_METADATA_TYPES` is singular-only, so a
 * plural spelling that reached it unfolded would skip the whole localization.
 *
 * A missing bundle is NOT a bail-out: `translateMetadataDocument` still
 * applies built-in fallbacks (the injected system-field labels on custom
 * objects). No locale is: nothing is translated then.
 *
 * [#23967] A `view` element is served without the `label` the translator
 * falls back to when the view stored none ({@link withoutInventedViewLabel}),
 * the rule the item read and the container read apply.
 *
 * `RestServer.translateMetaItems` delegates here, and the list chain
 * ({@link createMetaListAnswer}) runs it as its last step on both transports.
 */
export async function translateMetaList(
    sources: MetaListTranslationSources,
    metaType: string,
    items: unknown,
): Promise<unknown> {
    if (!(await isTranslatableMetaType(metaType))) return items;
    const raw: any = items;
    const arr: any[] | null = Array.isArray(raw)
        ? raw
        : (raw && typeof raw === 'object' && Array.isArray(raw.items) ? raw.items : null);
    if (!arr) return items;
    const i18n = await sources.resolveI18nService();
    const locale = sources.requestLocale(i18n);
    const bundles = metaTranslationBundlesOf(i18n, locale, (warning) => sources.reportTranslationFault?.(warning));
    if (!locale) return items;
    const { translateMetadataDocument } = await import('@objectstack/spec/system');
    // [#8284 · #20730] One protocol resolution for the whole page, for every
    // type with a packaged base (object, dashboard, view, report, and since
    // #30062 page, dataset, app, book); the lookup itself is a synchronous
    // in-memory registry read per element, by that element's own registry
    // name — a view's qualified `<object>.<viewKey>`.
    const p = PACKAGED_BASE_ACCESSORS.has(metaType) ? await sources.resolveProtocol() : undefined;
    // [#30062] A declared override's pair translations, read once per base for the page.
    const pairBundles = new Map<string, Promise<unknown>>();
    // [#33952] A patching package's own translations, read once per package for the page.
    const packageBundles = new Map<string, Promise<unknown>>();
    // `getMetaItems` elements are metadata documents (the list envelope is the
    // OUTER `{ type, items }`), so every element translates directly (#5563).
    const translated = await Promise.all(arr.map(async (item) => {
        const packagedBase = packagedObjectBaseOf(p, metaType, item?.name);
        // [#37622] An object has no declared override; its pair's tab-title translations instead.
        const pairBundle = p === undefined
            ? undefined
            : (await pairTranslationBundleOf(p, metaType, item, pairBundles))
                ?? (await objectPairRelatedListsBundleOf(p, metaType, item, packagedBase, pairBundles));
        const patchBundles = p === undefined ? undefined : await patchTranslationBundlesOf(p, metaType, item?.name, packageBundles);
        const options = metaItemTranslateOptions(i18n, locale, packagedBase, item);
        const out = translateMetadataDocument(metaType, item, itemBundleOf(i18n, bundles, packagedBase, item), {
            ...options,
            packagedBase,
            ...(pairBundle !== undefined ? { pairBundle: pairBundle as any } : {}),
            ...(patchBundles !== undefined ? { patchBundles: patchBundles as any } : {}),
        });
        if (!item || typeof item !== 'object') return out;
        if (metaType === 'view') return withoutInventedViewLabel(item, out);
        // [#30391] A renamed object's plural, read once per base for the page.
        if (metaType === 'object') {
            return withoutStaleObjectPlural(p, item, out, packagedBase, options, pairBundles);
        }
        return out;
    }));
    return Array.isArray(raw) ? translated : { ...raw, items: translated };
}

/**
 * [#20408] Translate ONE metadata document for the request's locale — the item
 * twin of {@link translateMetaList}. `metaType` is the canonical singular (the
 * caller folds its URL segment once — plural-spelling commit 2443bb4c4e, whose
 * card no longer resolves: the translatable set is singular-only, so an
 * unfolded plural would skip the whole localization).
 *
 * Takes the DOCUMENT, never the `getMetaItem` envelope (#5563): nav and field
 * labels live on the document. A missing bundle is not a bail-out (the
 * built-in fallbacks still apply); no locale is. The i18n service is resolved
 * only for a translatable type, and the protocol only for a type with a
 * packaged base — an object, a dashboard, a view or a report (#8284, #20730, #25788:
 * {@link packagedObjectBaseOf}), and since #30062 a page, a dataset, an app or a
 * book, each also handed its pair's own translations when the document is a
 * declared override ({@link pairTranslationBundleOf}).
 *
 * Moved here, unchanged, from `RestServer.translateMetaItem` (which now
 * delegates), so the runtime dispatcher's item read translates with the same
 * function instead of serving the authored labels.
 *
 * [#22614] A `view` document is classified ONCE, here, before any translator
 * reads it: a view CONTAINER goes to {@link translateMetaViewContainer}, a
 * single view to the spec's view translator. Both shapes are served under the
 * type `view` — the registry files a `defineView` container under the object
 * it binds and serves it on that key's by-name read — and the spec translator
 * the table dispatches `view` to reads a single view's `name`.
 *
 * [#23967] A single view is served without the `label` that translator falls
 * back to when the view stored none ({@link withoutInventedViewLabel}) — the
 * rule the container read and the list read apply.
 */
export async function translateMetaDocument(
    sources: MetaListTranslationSources,
    metaType: string,
    document: unknown,
): Promise<unknown> {
    if (!document || typeof document !== 'object') return document;
    if (!(await isTranslatableMetaType(metaType))) return document;
    const i18n = await sources.resolveI18nService();
    const locale = sources.requestLocale(i18n);
    const bundles = metaTranslationBundlesOf(i18n, locale, (warning) => sources.reportTranslationFault?.(warning));
    if (!locale) return document;
    if (metaType === 'view') {
        const { isAggregatedViewContainer } = await import('@objectstack/spec/ui');
        if (isAggregatedViewContainer(document)) {
            return translateMetaViewContainer(
                sources,
                document as Record<string, unknown>,
                (packagedBase, view) => itemBundleOf(i18n, bundles, packagedBase, view),
                (packagedBase, view) => metaItemTranslateOptions(i18n, locale, packagedBase, view),
            );
        }
    }
    const { translateMetadataDocument } = await import('@objectstack/spec/system');
    const p = PACKAGED_BASE_ACCESSORS.has(metaType) ? await sources.resolveProtocol() : undefined;
    const packagedBase = packagedObjectBaseOf(p, metaType, (document as any)?.name);
    // [#38195 N3] One read's cache, by base, as the list read keeps one: the
    // tab titles and a renamed object's plural ask the same pair once.
    const pairBundles = new Map<string, Promise<unknown>>();
    // [#30062] A declared override's pair translations: the ruled order's first rank.
    // [#37622] An object has no declared override; its pair's tab-title translations instead.
    const pairBundle = p === undefined
        ? undefined
        : (await pairTranslationBundleOf(p, metaType, document, pairBundles))
            ?? (await objectPairRelatedListsBundleOf(p, metaType, document, packagedBase, pairBundles));
    // [#33952] Each patching package's own translations: a patched field slot's second rank.
    const patchBundles = p === undefined ? undefined : await patchTranslationBundlesOf(p, metaType, (document as any)?.name);
    const options = metaItemTranslateOptions(i18n, locale, packagedBase, document);
    const translated = translateMetadataDocument(metaType, document as any, itemBundleOf(i18n, bundles, packagedBase, document), {
        ...options,
        packagedBase,
        ...(pairBundle !== undefined ? { pairBundle: pairBundle as any } : {}),
        ...(patchBundles !== undefined ? { patchBundles: patchBundles as any } : {}),
    });
    if (metaType === 'view') return withoutInventedViewLabel(document as Record<string, unknown>, translated);
    if (metaType === 'object' && translated && typeof translated === 'object') {
        // [#30391] A renamed object's plural.
        return withoutStaleObjectPlural(
            p, document as Record<string, unknown>, translated as Record<string, unknown>, packagedBase,
            options, pairBundles,
        );
    }
    return translated;
}

/**
 * [#22614] Translate a served view CONTAINER as a container — the by-name read
 * of a `defineView` document, which the registry files under the object it
 * binds ({@link deriveViewContainerObject}).
 *
 * The spec's `translateView` is the translator for ONE view, and it keys the
 * catalog on that view's `name`. A container has no `name` of its own when a
 * compiled artifact ships it (only the config boot's registrar stamps one), so
 * handing the container to it threw on the artifact boot, and on the config
 * boot it served the container as one view keyed by the object: a fabricated
 * `label` equal to the object name, and every view inside left untranslated.
 * ⛔ Guarding the `name` read instead would leave the container untranslated
 * in silence.
 *
 * So a container is translated in two parts, each through `translateView`
 * under its own key rule:
 *
 *  - **each view it expands to**, under the name the composer gives it
 *    (`expandViewContainer`, the one producer of a view's runtime identity, the
 *    same expansion the registrars run), with that view's packaged base looked
 *    up by that name — exactly what the by-name read of the expanded view
 *    (`<object>.<key>`) is translated with, so the two reads cannot disagree.
 *    The result lands back in the slot the view came from;
 *  - **the container's own `label` and `description`**, keyed by the object it
 *    binds, with the packaged container as the base.
 *
 * A string the catalog does not carry is never invented: the translator falls
 * back to a view's `name` for a missing label, and that fallback is not a
 * translation ({@link withoutInventedViewLabel}, through
 * {@link projectViewTranslation}). With no bundle, nothing changes and the SAME
 * container is returned.
 *
 * Known limit: a container saved at runtime on ANOTHER package's object is
 * expanded by the metadata protocol under its own name (`<object>.<name>.<key>`),
 * which this function does not reproduce; its views are translated under the
 * composer's names.
 */
async function translateMetaViewContainer(
    sources: MetaListTranslationSources,
    container: Record<string, unknown>,
    bundleFor: (packagedBase: unknown, view: unknown) => unknown,
    optionsFor: (packagedBase: unknown, view: unknown) => ResolveOptions,
): Promise<Record<string, unknown>> {
    const object = deriveViewContainerObject(container);
    // The registrars file nothing they cannot bind, so no read serves such a container.
    if (object === undefined) return container;
    const [{ translateView }, { expandViewContainer }] = await Promise.all([
        import('@objectstack/spec/system'),
        import('@objectstack/spec/ui'),
    ]);
    const protocol = await sources.resolveProtocol();
    const translate = (view: Record<string, unknown>, baseName: unknown): Record<string, unknown> => {
        const packagedBase = packagedObjectBaseOf(protocol, 'view', baseName);
        // [#43800] An expanded view is owned by the package of its container.
        const owned = itemOwnerPackageId(view) === undefined ? container : view;
        return translateView(view as any, bundleFor(packagedBase, owned) as any, {
            ...optionsFor(packagedBase, owned),
            packagedBase,
        }) as unknown as Record<string, unknown>;
    };

    // The container's own strings. The key the registry files it under is its
    // `name` when it carries one (a source registrar refuses a `name` that is
    // not the object, a save stamps the save name), else the object.
    const ownName = typeof container.name === 'string' && container.name !== '' ? container.name : object;
    const ownInput = { ...container, name: object, object };
    let next = projectViewTranslation(container, ownInput, translate(ownInput, ownName));

    // Each view, by the item the composer expands its slot into.
    const items = expandViewContainer(object, container) as ExpandedViewItem[];
    const lists = items.filter((item) => item.viewKind === 'list');
    const forms = items.filter((item) => item.viewKind === 'form');
    const slotTranslation = (slot: unknown, item: ExpandedViewItem | undefined): unknown => {
        if (item === undefined || !slot || typeof slot !== 'object' || Array.isArray(slot)) return slot;
        const input = item as unknown as Record<string, unknown>;
        return projectViewTranslation(slot as Record<string, unknown>, input, translate(input, item.name));
    };
    const put = (key: string, value: unknown): void => {
        if (value === next[key]) return;
        if (next === container) next = { ...container };
        next[key] = value;
    };
    const slotRecord = (key: string, itemFor: (slotKey: string, slot: unknown) => ExpandedViewItem | undefined): void => {
        const record = next[key];
        if (!record || typeof record !== 'object' || Array.isArray(record)) return;
        let out = record as Record<string, unknown>;
        for (const [slotKey, slot] of Object.entries(record)) {
            const translated = slotTranslation(slot, itemFor(slotKey, slot));
            if (translated === slot) continue;
            if (out === record) out = { ...(record as Record<string, unknown>) };
            out[slotKey] = translated;
        }
        put(key, out);
    };
    // The composer's order, from its docblock: each family's NAMED views first,
    // in entry order, then the default. A `listViews` entry is the first claim
    // on its `<object>.<key>`, so it is never renamed and is found by name. The
    // default `list` and the default `form` are the items the composer flags
    // `isDefault` (a `list` restating a named list collapses into that item; a
    // named list is flagged only when there is no `list`). A `formViews` entry
    // can be renamed by a list that took its name, so it is found by position
    // among the named forms — entries that are not objects expand to nothing.
    slotRecord('listViews', (slotKey) => lists.find((item) => item.name === `${object}.${slotKey}`));
    if (next.list && typeof next.list === 'object') {
        put('list', slotTranslation(next.list, lists.find((item) => item.isDefault)));
    }
    const namedForms = forms.filter((item) => !item.isDefault);
    let formPosition = 0;
    slotRecord('formViews', (_slotKey, slot) =>
        slot && typeof slot === 'object' ? namedForms[formPosition++] : undefined);
    if (next.form && typeof next.form === 'object') {
        put('form', slotTranslation(next.form, forms.find((item) => item.isDefault)));
    }
    return next;
}

/**
 * [#22614] Land what `translateView` changed on `input` onto `target` — the
 * container itself, or the slot `input` was expanded from — copy on write,
 * `target` itself when nothing changed.
 *
 * Every top-level string the translator overlays (`label`, `description`)
 * lands on `target`, and so does every key it replaced in the view's `config`
 * (`bulkActionDefs`): an expanded view nests its whole list or form body under
 * `config`, and the slot IS that body. The expansion's own identity keys are
 * never copied. The translator's `label` fallback is not a translation and
 * never lands ({@link withoutInventedViewLabel}).
 */
function projectViewTranslation(
    target: Record<string, unknown>,
    input: Record<string, unknown>,
    translated: Record<string, unknown>,
): Record<string, unknown> {
    let out = target;
    const set = (key: string, value: unknown): void => {
        if (value === out[key]) return;
        if (out === target) out = { ...target };
        out[key] = value;
    };
    for (const [key, value] of Object.entries(withoutInventedViewLabel(input, translated))) {
        if (key === 'config' || VIEW_EXPANSION_IDENTITY_KEYS.has(key) || value === input[key]) continue;
        set(key, value);
    }
    const config = translated.config;
    const inputConfig = input.config;
    if (config !== inputConfig && config && typeof config === 'object' && inputConfig && typeof inputConfig === 'object') {
        for (const [key, value] of Object.entries(config)) {
            if (value !== (inputConfig as Record<string, unknown>)[key]) set(key, value);
        }
    }
    return out;
}

/**
 * [#22614 · #23967] `translated` — what the spec's `translateView` answered for
 * the view `input` — without the `label` that translator invents. It answers
 * `input.label ?? input.name` when the catalog carries no string for the view,
 * so a view stored with no `label` comes back carrying its own name, and the
 * spec declares a view's `label` optional with no default: that value was
 * authored by nobody and translated from nothing, and a reader could tell it
 * from a real label only by comparing it to `name`.
 *
 * The rule: a `label` equal to `input.name` where `input` carried none (absent
 * or nullish) is the fallback, and `input`'s own value takes its place — no
 * `label` key when `input` had none. An authored `label`, even one equal to the
 * view's name, and a catalog string that differs from the name are served
 * unchanged; a catalog string equal to the name cannot be told from the
 * fallback and goes with it.
 *
 * ONE rule for every `view` read this module translates: the item read
 * ({@link translateMetaDocument}), the list read ({@link translateMetaList})
 * and each part of a container ({@link projectViewTranslation}). Returns
 * `translated` itself when nothing is dropped.
 */
function withoutInventedViewLabel(
    input: Record<string, unknown>,
    translated: Record<string, unknown>,
): Record<string, unknown> {
    if (input.label != null || translated.label !== input.name) return translated;
    const served: Record<string, unknown> = { ...translated };
    if ('label' in input) served.label = input.label;
    else delete served.label;
    return served;
}

/** The keys `expandViewContainer` stamps on an item — its identity, never the view's own content. */
const VIEW_EXPANSION_IDENTITY_KEYS: ReadonlySet<string> = new Set([
    'name', 'object', 'viewKind', 'order', 'scope', 'isDefault', '_diagnostics',
]);

/**
 * [#5563 · #10235 · #20408] The one place a single-item read rebuilds its
 * response body around the document it serves: `envelope` supplies the
 * identity and the ADR-0008 OCC carriers (`lock`, `provenance`, …), `document`
 * is the (gated, locale-collapsed, masked) document that belongs under `item`,
 * translated ({@link translateMetaDocument}).
 *
 * Beside an OBJECT schema it serves the per-column `sortability` projection
 * (#10235), computed from the caller's RUNTIME view of the final document —
 * post ADR-0106 mask — and never inside `item` (`FieldSchema` is strict; the
 * key must stay un-authorable). [#22250] `runtimeDocument` is that view
 * (`resolveObjectSchemaRuntimeView`): the served document itself for every
 * caller the mask projects, so the domain is exactly the field set they are
 * served; for a D4-exempt caller, served the definition whole for authoring,
 * the fields their own field permission reads — a sort the data route refuses
 * them is never offered. Defaults to `document`.
 *
 * Moved here, unchanged, from `RestServer.translateMetaEnvelope` (which now
 * delegates), so the runtime dispatcher's item read answers the same body —
 * it served neither the translation nor `sortability`.
 */
export async function translateMetaEnvelope(
    sources: MetaListTranslationSources,
    metaType: string,
    envelope: Readonly<Record<string, unknown>> | undefined,
    document: unknown,
    runtimeDocument: unknown = document,
): Promise<Record<string, unknown>> {
    const sortability = metaType === 'object'
        && runtimeDocument && typeof runtimeDocument === 'object' && !Array.isArray(runtimeDocument)
        ? { sortability: resolveObjectSortability(runtimeDocument) }
        : {};
    let translationWarning: string | undefined;
    const item = await translateMetaDocument(
        {
            ...sources,
            reportTranslationFault: (warning) => {
                translationWarning = warning;
                sources.reportTranslationFault?.(warning);
            },
        },
        metaType,
        document,
    );
    return {
        ...envelope,
        ...sortability,
        item,
        ...withTranslationWarningOf(translationWarning),
    };
}

/**
 * [#35707] The `translationWarning` member of a `/meta` answer
 * (`GetMetaItemsResponseSchema`, `GetMetaItemResponseSchema`): the sentence
 * {@link translationBundleOf} reported for this answer's translation, or
 * nothing. Only a fault reports one, so a healthy answer is the body it was.
 */
function withTranslationWarningOf(warning: string | undefined): { translationWarning?: string } {
    return typeof warning === 'string' && warning.length > 0 ? { translationWarning: warning } : {};
}

/**
 * [#35707] A list answer with its `translationWarning` beside the items: on
 * the `{ type, items }` envelope the spec declares. A bare array (a protocol
 * that answers the list without its envelope) has no member to carry it and is
 * answered as it came; the server log says the fault either way.
 */
function withListTranslationWarning(data: unknown, warning: string | undefined): unknown {
    const member = withTranslationWarningOf(warning);
    if (member.translationWarning === undefined) return data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
    return { ...(data as Record<string, unknown>), ...member };
}

// ── The object mask's answer ──────────────────────────────────────────────────

/** [ADR-0106 D6 tier 2] The cache posture a schema served under an UNDETERMINED field visibility carries. */
export const META_UNDETERMINED_CACHE_CONTROL = 'private, no-store';

/**
 * [#20408] Project ONE object schema through the caller's ADR-0106 posture —
 * the decision every schema-serving `/meta` exit makes, on both transports:
 *
 *  - `project` — the readable fields only (D1). A projection that leaves NO
 *    field is a fault (`ok: false`), never an empty-fields `200` (D6: "silently
 *    wrong UI **and** cacheable poison");
 *  - `undetermined` (D6 tier 2) — the schema UNMASKED, and so served
 *    {@link META_UNDETERMINED_CACHE_CONTROL}: no shared cache may store or
 *    revalidate a body no mask touched;
 *  - `passthrough` — as given;
 *  - `hidden` — [ruling record 6787890900] `ok: false` with `hidden`: the
 *    caller may not read the object, so the exit answers as for a name that
 *    names no object (a list leaves it out), ⛔ never as the D6 fault.
 *
 * The runtime dispatcher masked without the second half: an undetermined
 * posture's schema went out with no `Cache-Control` at all, where `RestServer`
 * answers `private, no-store` — the header the ADR (and the posture's own
 * `warn` line) promises.
 *
 * [#21884] Hand it the posture RELATED to this document
 * (`relateObjectSchemaMaskPosture`): an action param reading another object
 * through `objectOverride` is judged against that object, and a posture nobody
 * related withholds such an action (fail closed).
 */
export function projectMetaObjectSchema(
    posture: ObjectSchemaMaskPosture,
    document: unknown,
): { ok: true; document: any; cacheControl?: typeof META_UNDETERMINED_CACHE_CONTROL } | { ok: false; hidden?: true } {
    const masked = applyObjectSchemaMask(document, posture);
    if (masked.hidden) return { ok: false, hidden: true };
    if (masked.emptied) return { ok: false };
    return posture.kind === 'undetermined'
        ? { ok: true, document: masked.document, cacheControl: META_UNDETERMINED_CACHE_CONTROL }
        : { ok: true, document: masked.document };
}

/**
 * What {@link projectMetaActionForCaller} answers for one action entry:
 *
 *  - `serve` — the entry is served to this caller as declared (the object
 *    door's projection keeps it; it is never rewritten). `object` is the
 *    action's own object as this caller is served it, present only where that
 *    object was projected; `cacheControl` is the
 *    {@link META_UNDETERMINED_CACHE_CONTROL} an undetermined posture owes;
 *  - `withhold` — the projection drops it: the caller is answered as for an
 *    action that does not exist;
 *  - `fault` — the caller's field visibility on `object` cannot be evaluated,
 *    or the projection would leave it no field (ADR-0106 D6), which the door
 *    answers as its field-visibility fault.
 */
export type MetaActionProjection =
    | { kind: 'serve'; object?: any; cacheControl?: typeof META_UNDETERMINED_CACHE_CONTROL }
    | { kind: 'withhold' }
    | { kind: 'fault'; object: string };

/** What {@link projectMetaActionForCaller} reads, for one request. */
export interface MetaActionProjectionSources {
    /** This request's object-schema masker (`resolveObjectMasker` for `object`), asked per object name. */
    masker(objectName: string): Promise<ObjectSchemaMaskPosture>;
    /** The definition of the object `name`, or `undefined` when there is none. A rejection is a fault, never "none". */
    readObject(name: string): Promise<unknown>;
}

/** An object definition the object projection can project: a record carrying a `fields` record. */
function projectableObject(definition: unknown): definition is Record<string, unknown> {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) return false;
    const fields = (definition as Record<string, unknown>).fields;
    return !!fields && typeof fields === 'object' && !Array.isArray(fields);
}

/**
 * [ADR-0106 D1] ONE action entry as this caller is served it — the one rule
 * every door that serves an action entry asks: the `/meta` action list and
 * item read on both transports, and MCP `list_actions`.
 *
 * It is the `/meta` object door's projection, not a second one. The action is
 * projected as its own object's only `actions` entry
 * ({@link projectMetaObjectSchema} over the posture related to that document,
 * `maskDeniedFieldReferences` → `actionParamReadsDenied`), so it is withheld
 * exactly where `GET /meta/object/:name` drops it from that object: a param
 * whose `field` the caller cannot read, judged on the object the param names
 * (`objectOverride` if set, else the action's own object), or any other
 * position of the action that reads such a field.
 *
 * `ownerName` is the action's own object, `undefined` for an object-less one.
 * Where it names no object definition the action carries no field of an own
 * object, so only its `objectOverride` params are judged
 * (`actionServedWithoutOwnObject`), each against the caller's posture on the
 * object it names: a posture that cannot be evaluated or is undetermined
 * withholds the action (fail closed, as a related object does on the object
 * door).
 *
 * Who is projected is the masker's decision alone (ADR-0106 D4/D6/D8): a
 * `passthrough` posture — a D4-exempt caller, a deployment with no security
 * service or with the mask switched off — is served every action as declared,
 * with no object read.
 */
export async function projectMetaActionForCaller(
    sources: MetaActionProjectionSources,
    action: unknown,
    ownerName: string | undefined,
): Promise<MetaActionProjection> {
    if (ownerName !== undefined) {
        let posture: ObjectSchemaMaskPosture | undefined;
        let evaluationError: ObjectSchemaMaskEvaluationError | undefined;
        try {
            // [ruling record 6787890900] The field half only: an action is
            // judged on its object's field projection, whether or not the
            // object itself is served to this caller (the rule moves the
            // schema doors, not this verdict).
            posture = objectSchemaFieldPosture(await sources.masker(ownerName));
        } catch (error) {
            if (!(error instanceof ObjectSchemaMaskEvaluationError)) throw error;
            evaluationError = error;
        }
        if (posture?.kind === 'passthrough') return { kind: 'serve' };
        const definition = await sources.readObject(ownerName);
        if (projectableObject(definition)) {
            if (evaluationError || !posture) return { kind: 'fault', object: ownerName };
            const document = { ...definition, actions: [action] };
            const masked = projectMetaObjectSchema(await relateObjectSchemaMaskPosture(posture, document), document);
            if (!masked.ok) return { kind: 'fault', object: ownerName };
            const kept = Array.isArray(masked.document?.actions) && masked.document.actions.length === 1;
            if (!kept) return { kind: 'withhold' };
            return masked.cacheControl
                ? { kind: 'serve', object: masked.document, cacheControl: masked.cacheControl }
                : { kind: 'serve', object: masked.document };
        }
    }
    const targets = actionObjectOverrideTargets(action, ownerName);
    if (targets.length === 0) return { kind: 'serve' };
    const related = new Map<string, ReadonlySet<string> | undefined>();
    for (const target of targets) {
        let posture: ObjectSchemaMaskPosture | undefined;
        try {
            posture = objectSchemaFieldPosture(await sources.masker(target)); // [ruling record 6787890900] as above
        } catch (error) {
            if (!(error instanceof ObjectSchemaMaskEvaluationError)) throw error;
        }
        if (posture?.kind === 'passthrough') return { kind: 'serve' };
        related.set(target, posture?.kind === 'project' ? posture.readable : undefined);
    }
    return actionServedWithoutOwnObject(action, ownerName, related) ? { kind: 'serve' } : { kind: 'withhold' };
}

/**
 * [ADR-0106 D1] The own object of a STANDALONE `action` entry the `/meta`
 * doors serve: its spec `objectName`, or `undefined` for an object-less one.
 */
function metaActionOwnerName(action: unknown): string | undefined {
    const objectName = action && typeof action === 'object' ? (action as { objectName?: unknown }).objectName : undefined;
    return typeof objectName === 'string' && objectName !== '' ? objectName : undefined;
}

/**
 * [ADR-0106 D1] {@link MetaActionProjectionSources} for one `/meta` request:
 * the transport's masker, each object's posture asked once, and the object
 * definitions read once, from the gate's own `object` list read (none of it is
 * served). A list read that is absent or rejects is a fault, ⛔ never "no
 * object": that would judge every action as object-less.
 */
function metaActionProjectionSources(
    listSource: MetaReadGateListSource,
    masker: (objectName: string) => Promise<ObjectSchemaMaskPosture>,
): MetaActionProjectionSources {
    const postures = new Map<string, Promise<ObjectSchemaMaskPosture>>();
    let objects: Promise<Map<string, unknown>> | undefined;
    const readObjects = async (): Promise<Map<string, unknown>> => {
        const pending = listSource.listMetaItems('object');
        if (pending === undefined) {
            throw new TypeError('No metadata list read is available to resolve the objects an action entry reads.');
        }
        const byName = new Map<string, unknown>();
        for (const item of metaItemsArray(await pending)) {
            if (item && typeof item === 'object' && typeof item.name === 'string') byName.set(item.name, item);
        }
        return byName;
    };
    return {
        masker: (objectName) => {
            let posture = postures.get(objectName);
            if (!posture) postures.set(objectName, (posture = masker(objectName)));
            return posture;
        },
        readObject: async (name) => (await (objects ??= readObjects())).get(name),
    };
}

/**
 * [ADR-0106 D1] ONE `action` item a `/meta` item read is about to serve, as
 * this caller is served it ({@link projectMetaActionForCaller}, over the
 * transport's masker and its gate's `object` list read). Asked by the item
 * chain ({@link createMetaItemAnswer} step 4a) and by `RestServer`'s cached
 * arm, which is `GET /meta/action/:name`'s default door: one decision for both
 * arms. A `withhold` is answered as the read answers a name with nothing
 * behind it.
 */
export async function projectMetaActionItem(
    sources: MetaReadGateListSource & Pick<MetaItemAnswerSources, 'resolveObjectMasker'>,
    action: unknown,
): Promise<MetaActionProjection> {
    return projectMetaActionForCaller(
        metaActionProjectionSources(sources, await sources.resolveObjectMasker()),
        action, metaActionOwnerName(action),
    );
}

/**
 * [ADR-0106 D1] Every action entry of a listed `action` page as this caller is
 * served it ({@link projectMetaActionForCaller}): a withheld entry is left out,
 * as the object door leaves it out of its object. One object whose field
 * visibility cannot be evaluated fails the whole list (`ok: false`, naming it),
 * as the `object` list does; the page is served `private, no-store` when any
 * entry's posture was undetermined.
 */
async function projectMetaActionList(
    sources: MetaActionProjectionSources,
    items: readonly any[],
): Promise<{ ok: true; items: any[]; cacheControl?: typeof META_UNDETERMINED_CACHE_CONTROL } | { ok: false; object: string }> {
    const served: any[] = [];
    let cacheControl: typeof META_UNDETERMINED_CACHE_CONTROL | undefined;
    for (const item of items) {
        const projected = await projectMetaActionForCaller(sources, item, metaActionOwnerName(item));
        if (projected.kind === 'fault') return { ok: false, object: projected.object };
        if (projected.kind === 'withhold') continue;
        cacheControl ??= projected.cacheControl;
        served.push(item);
    }
    return cacheControl ? { ok: true, items: served, cacheControl } : { ok: true, items: served };
}

/**
 * [#42472] The `object_extension` metadata type: an item extending another
 * package's object. Every check folds the read's type by `canonicalMetaUrlType`
 * first: `pluralToSingular` leaves `object_extensions` as written, while the
 * protocol resolves it to this type and serves the item.
 */
const OBJECT_EXTENSION_META_TYPE = 'object_extension';

/**
 * [ADR-0106 D1 · #42472] What {@link projectMetaObjectExtensionForCaller}
 * answers for one `object_extension` item: `serve` the item as this caller is
 * served it (the same reference when nothing is withheld), `withhold` when the
 * object read would not serve this caller the object the item extends (the
 * door answers it as a name with nothing behind it, and a list leaves it
 * out), or `fault` when the caller's visibility on the extended object cannot
 * be evaluated, which the door answers as its field-visibility fault.
 */
export type MetaObjectExtensionProjection =
    | { kind: 'serve'; document: any; fingerprint: string }
    | { kind: 'withhold' }
    | { kind: 'fault'; object: string };

/**
 * [ADR-0106 D1 · #42472] ONE `object_extension` item as this caller is served
 * it: a caller who cannot read a field does not receive its name from an
 * `object_extension` read, as with the object document. The rule is
 * `applyObjectExtensionMask` (`@objectstack/metadata-core`), over the object
 * mask's posture on the extended object, related to the child objects the
 * item reads; the extended object's declared fields are read from the gate's
 * own `object` list read (none of it served), so a name of it inside a rule
 * or an expression is recognised. Asked by every door that serves the item:
 * the `/meta` item, list and layered chains on both transports, and the
 * runtime `/published` read.
 *
 * [ADR-0106, ruling record 6787890900] The extension follows the object it
 * extends: a caller the object read answers as for a name that names no
 * object (the posture is `hidden`, the object read's own decision) is
 * answered `withhold`, before any name is judged. A posture that cannot be
 * evaluated is the `fault`, never a served item.
 */
export async function projectMetaObjectExtensionForCaller(
    sources: MetaActionProjectionSources,
    extension: unknown,
): Promise<MetaObjectExtensionProjection> {
    const extend = extension && typeof extension === 'object'
        ? (extension as { extend?: unknown }).extend
        : undefined;
    if (typeof extend !== 'string' || extend === '') return { kind: 'serve', document: extension, fingerprint: '' };
    let posture: ObjectSchemaMaskPosture;
    try {
        posture = await sources.masker(extend);
    } catch (error) {
        if (error instanceof ObjectSchemaMaskEvaluationError) return { kind: 'fault', object: extend };
        throw error;
    }
    if (posture.kind === 'hidden') return { kind: 'withhold' };
    if (objectSchemaFieldPosture(posture).kind === 'passthrough') return { kind: 'serve', document: extension, fingerprint: '' };
    const definition = await sources.readObject(extend);
    const declared = projectableObject(definition) ? Object.keys(definition.fields as Record<string, unknown>) : undefined;
    const masked = applyObjectExtensionMask(extension, await relateObjectExtensionMaskPosture(posture, extension), declared);
    if (masked.hidden) return { kind: 'withhold' };
    return { kind: 'serve', document: masked.document, fingerprint: masked.fingerprint };
}

/**
 * [ADR-0106 D1 · #42472] ONE `object_extension` item a `/meta` read is about
 * to serve, as this caller is served it
 * ({@link projectMetaObjectExtensionForCaller}, over the transport's masker
 * and its gate's `object` list read).
 */
export async function projectMetaObjectExtensionItem(
    sources: MetaReadGateListSource & Pick<MetaItemAnswerSources, 'resolveObjectMasker'>,
    extension: unknown,
): Promise<MetaObjectExtensionProjection> {
    return projectMetaObjectExtensionForCaller(
        metaActionProjectionSources(sources, await sources.resolveObjectMasker()), extension,
    );
}

/**
 * [ADR-0106 D1 · #42472] Every item of a listed `object_extension` page as
 * this caller is served it; an item extending an object this caller is not
 * served is left out, as the `object` list leaves that object out. One
 * extended object whose visibility cannot be evaluated fails the whole list
 * (`ok: false`, naming it), as the `object` list does.
 */
async function projectMetaObjectExtensionList(
    sources: MetaActionProjectionSources,
    items: readonly any[],
): Promise<{ ok: true; items: any[] } | { ok: false; object: string }> {
    const served: any[] = [];
    for (const item of items) {
        const projected = await projectMetaObjectExtensionForCaller(sources, item);
        if (projected.kind === 'fault') return { ok: false, object: projected.object };
        if (projected.kind === 'withhold') continue;
        served.push(projected.document);
    }
    return { ok: true, items: served };
}

/**
 * [ADR-0106 D5(2)] Project every object schema of a listed `object` page. One
 * unevaluable object fails the whole list (`ok: false`, naming it) — serving the
 * rest would leave a hole in the projection no client can see — whether its
 * posture threw (D6 tier 3, {@link ObjectSchemaMaskEvaluationError}) or its
 * projection emptied it; any other throw propagates. The page is served
 * `private, no-store` when ANY object's posture was undetermined.
 */
async function maskMetaObjectList(
    masker: (objectName: string) => Promise<ObjectSchemaMaskPosture>,
    items: readonly any[],
): Promise<{ ok: true; items: any[]; cacheControl?: typeof META_UNDETERMINED_CACHE_CONTROL } | { ok: false; object: string }> {
    const projected: any[] = [];
    let cacheControl: typeof META_UNDETERMINED_CACHE_CONTROL | undefined;
    for (const item of items) {
        const objectName = String(item?.name ?? '');
        let posture: ObjectSchemaMaskPosture;
        try {
            posture = await masker(objectName);
        } catch (maskError) {
            if (maskError instanceof ObjectSchemaMaskEvaluationError) return { ok: false, object: objectName };
            throw maskError;
        }
        // [#21884] The params that read another object through `objectOverride`
        // are judged against THAT object — related here, after the fetch.
        const masked = projectMetaObjectSchema(await relateObjectSchemaMaskPosture(posture, item), item);
        // [ruling record 6787890900] An object the caller may not read is left out.
        if (!masked.ok && masked.hidden) continue;
        if (!masked.ok) return { ok: false, object: objectName };
        cacheControl ??= masked.cacheControl;
        projected.push(masked.document);
    }
    return cacheControl ? { ok: true, items: projected, cacheControl } : { ok: true, items: projected };
}

// ── THE list answer ───────────────────────────────────────────────────────────

/** Everything {@link createMetaListAnswer} reads, supplied by the transport. */
export interface MetaListAnswerSources extends MetaItemReadGateSources {
    /**
     * This request's locale, as {@link MetaListTranslationSources.requestLocale}
     * reads it — the doc locale collapse asks it with no i18n service, so only
     * the request's own preference counts there.
     */
    requestLocale(i18n?: unknown): string | undefined;
    /**
     * The translation step: {@link translateMetaList} over this transport's
     * I/O, handed the folded `metaType`. A port rather than a call so each
     * transport keeps ONE entry into it (`RestServer.translateMetaItems`).
     *
     * [#35707] `reportTranslationFault` is handed on as the translation's
     * {@link MetaListTranslationSources.reportTranslationFault}, so the chain
     * serves the fault's sentence as the answer's `translationWarning`.
     */
    translateList(metaType: string, items: unknown, reportTranslationFault?: (warning: string) => void): Promise<unknown>;
    /**
     * [#5224] The endpoint matcher this request's `api` face asks — the
     * `metadata` service occupying the slot, or `undefined`. It is PROBED here
     * (`matchEndpoint` is optional on `IMetadataService`), so a transport hands
     * in the occupant, not a verdict.
     */
    resolveEndpointMatcher(): Promise<unknown>;
    /**
     * [#5224] Say — once, in the transport's own words and naming its own
     * remedy — that no matcher is reachable, so the `api` face lists what is
     * STORED (Route & surface ownership rule 3: absence must be loud).
     */
    notifyMissingEndpointMatcher(surface: string): void;
    /**
     * [ADR-0106 D2 · #20408] This request's object-schema masker — the
     * transport's own posture resolver (its caller, its security service, its
     * enablement switch), resolved ONCE per page and asked per object name. It
     * REJECTS with `ObjectSchemaMaskEvaluationError` on D6 tier 3. Asked only
     * for a non-empty `object` list.
     *
     * What the chain does with each posture — the projection, the tier-3 and
     * emptied faults, and the `private, no-store` an undetermined posture owes
     * — is the chain's ({@link projectMetaObjectSchema}), so both transports
     * answer it alike. It used to be a whole-mask port, and the dispatcher's
     * took the projection without the cache header.
     */
    resolveObjectMasker(): Promise<(objectName: string) => Promise<ObjectSchemaMaskPosture>>;
}

/** The request facts the list chain reads — no transport shape. */
export interface MetaListRequest {
    /** The SINGULAR type (the caller folds `/meta/docs` once, at its boundary). */
    readonly metaType: string;
    /** The list route's query. The chain reads `id`, `object`, `include` and [#29236] `names` off it (and `locale`, through `requestLocale`). */
    readonly query: Readonly<Record<string, unknown>> | undefined;
    /**
     * `?preview=draft`, ADMITTED — the transport's own declaration, made with
     * its admission at the list entry (#20338) and ⛔ never re-read here. The
     * `api` face is exempt for it.
     */
    readonly previewDrafts: boolean;
}

/**
 * What the chain answers: the list to send (the input's shape — a bare array
 * or the `{ type, items }` envelope), or the object whose mask could not be
 * evaluated, which the transport answers as its D6 tier-3 fault.
 *
 * [#20408] `cacheControl` — the `Cache-Control` the list must be served under:
 * {@link META_UNDETERMINED_CACHE_CONTROL} when any listed object schema was
 * served under an undetermined field visibility (ADR-0106 D6 tier 2), and no
 * `etag`. [#27627] Otherwise `private, no-cache` and `etag`, the weak
 * validator of `data` itself — the served list, after every step below
 * (`metaRepresentationCaching` in `./meta-representation-validator.ts` says
 * why the served bytes, and only they, are hashed). A transport that answers
 * conditional requests compares `If-None-Match` against `etag`.
 */
export type MetaListAnswer =
    | { ok: true; data: unknown; cacheControl: string; etag?: string }
    | { ok: false; object: string };

/**
 * [#28548] The list chain's answer to a narrowing filter sent EMPTY — `?id=`
 * on the app list, `?object=` on the view list and [#39612] the form list (and [#39708] every list of step 4b). Each was read as absent, so a
 * caller whose name came out blank — who asked for ONE app, or for the views
 * of ONE object — was answered every item it may see: the #27484 class (a
 * blank `$searchFields` read as absent), refused the way that fix refuses it —
 * `400 VALIDATION_ERROR` naming the parameter, so the caller learns its request
 * named nothing instead of reading a plausible wrong list.
 *
 * Asked by steps 3, 4 and 4a of {@link createMetaListAnswer}, AFTER the per-caller
 * gate (step 2), which keeps its place. Only the empty string: a value that
 * names nothing real (`' '`, `nope`) still narrows to the empty list. THROWS,
 * so each transport's own `catch` shapes it (`RestServer`'s `handleRouteError`,
 * the dispatcher's `errorFromThrown`), as {@link refuseUnknownMetaListType} does.
 */
function refuseEmptyListFilter(param: 'id' | 'object', names: 'app' | 'object', lists: string): never {
    throwListFilterRefusal(param, param, names, lists, 'got ""', `an empty ${names} name`);
}

/**
 * The list chain's answer to a BRACKETED spelling of a one-name filter —
 * `?id[]=NAME` or `?id[0]=NAME` on the app list (step 3), `?object[]=NAME` or
 * `?object[0]=NAME` on the view list (step 4) and [#39612] the form list
 * (step 4a): any key that opens `param[`. A
 * client that serialises arrays qs-style sends it; every adapter hands the key
 * through as spelled (`readQuery` in `plugin-hono-server`, `readDispatchQuery`
 * in `@objectstack/hono`), so the step, which reads `query[param]`, never saw
 * it, and the caller who asked for one app, or for one object's views, was
 * answered every item it may see. Refused with {@link refuseEmptyListFilter}'s
 * answer — one sentence frame, `400 VALIDATION_ERROR` — naming the key as
 * sent: the filter takes exactly one name, spelled `?param=NAME`. A bracketed
 * key beside a plain one is refused too: the request carries two spellings of
 * one filter.
 *
 * Only the type whose step reads `param` judges its bracketed spelling; on
 * every other type the key is not read, as no other spelling of it is.
 */
function refuseBracketedListFilter(
    query: Readonly<Record<string, unknown>> | undefined,
    param: 'id' | 'object',
    names: 'app' | 'object',
    lists: string,
): void {
    const key = bracketedKeyOf(query, param);
    if (key === undefined) return;
    throwListFilterRefusal(
        param, key, names, lists,
        `the '${param}' filter takes exactly one ${names} name, spelled ?${param}=NAME`, `a bracketed '${param}' key`,
    );
}

/** The first query key that opens `param[` (a qs-style array spelling of `param`), or `undefined`. */
function bracketedKeyOf(query: unknown, param: string): string | undefined {
    if (!query || typeof query !== 'object') return undefined;
    return Object.keys(query).find((k) => k.startsWith(`${param}[`));
}

/** The one sentence frame of the `/meta` list doors' narrowing-filter refusals. */
function listFilterRefusalMessage(
    key: string,
    names: string,
    got: string,
    notAFilter: string,
    served: 'list' | 'tree',
    unscoped: string,
): string {
    return `Query parameter '${key}' names no ${names}; ${got}. The ${served} was not served: ${notAFilter} `
        + `is not a filter. Name one ${names}, or leave the parameter out to ${unscoped}.`;
}

/** {@link listFilterRefusalMessage}, thrown, so each transport's own `catch` shapes it. */
function throwListFilterRefusal(
    param: 'id' | 'object',
    key: string,
    names: 'app' | 'object',
    lists: string,
    got: string,
    notAFilter: string,
): never {
    const err: any = new Error(
        listFilterRefusalMessage(key, names, got, notAFilter, 'list', `list every ${lists} you can see`),
    );
    err.status = 400;
    err.code = 'VALIDATION_ERROR';
    err.param = param;
    throw err;
}

/** The items of a list shape this chain serves, or `null` for anything else (left alone, never replaced). */
function listItemsOf(raw: unknown): any[] | null {
    if (Array.isArray(raw)) return raw;
    return raw && typeof raw === 'object' && Array.isArray((raw as any).items) ? (raw as any).items : null;
}

/** `raw`'s shape around new items. */
function withItems(raw: unknown, items: any[]): unknown {
    return Array.isArray(raw) ? items : { ...(raw as any), items };
}

/** How many items of each `name` a list holds. */
function itemCountsByName(list: readonly unknown[] | null): Map<string, number> {
    const counts = new Map<string, number>();
    for (const it of list ?? []) {
        const name = it && typeof it === 'object' ? (it as { name?: unknown }).name : undefined;
        if (typeof name === 'string') counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
}

/**
 * [#36894] The list envelope `visible` with its `changedAt` (when the stored
 * row each listed item serves last changed, keyed by name) keyed only by the
 * names of which it still lists every item the store's answer `stored` listed,
 * and without it when none is left. Anything else is answered as it is.
 *
 * The per-caller gate and the query filters leave items out. An entry for a
 * name no item of which is listed tells the caller a name, and when it
 * changed, that the answer does not list. And the store's entry for a name
 * two or more items share is the latest of all of them, so once one of them
 * is left out it may be that item's time, served under a name whose listed
 * items have none or an older one: that entry is dropped too, never
 * recomputed (the per-item times never leave the store).
 */
function withChangedAtOfListedNames(stored: unknown, visible: unknown): unknown {
    const list = listItemsOf(visible);
    if (!list || Array.isArray(visible)) return visible;
    const changedAt = (visible as { changedAt?: unknown }).changedAt;
    if (changedAt === undefined) return visible;
    const { changedAt: _held, ...rest } = visible as Record<string, unknown>;
    if (!changedAt || typeof changedAt !== 'object' || Array.isArray(changedAt)) return rest;
    const before = itemCountsByName(listItemsOf(stored));
    const after = itemCountsByName(list);
    const kept = Object.entries(changedAt as Record<string, unknown>)
        .filter(([name]) => (after.get(name) ?? 0) > 0 && (after.get(name) ?? 0) >= (before.get(name) ?? 0));
    if (kept.length === Object.keys(changedAt).length) return visible;
    return kept.length === 0 ? rest : { ...rest, changedAt: Object.fromEntries(kept) };
}

/**
 * [#25333, ADR-0131 D3/D4] The `position` list's `?include=grants` step: each
 * listed position gains, as served decorations beside `_packageId` and the
 * rest,
 *
 *  - `_holderCount` — how many people hold it in the caller's active
 *    organization, or `null` when no count is a fact for this caller (see
 *    `PositionGrantSummary.holderCount`);
 *  - `_grantedPermissionSets` — the sets it grants its holders, in force, each
 *    with `via: 'definition'` (a set that only shares the position's name is
 *    not granted, so it is not listed).
 *
 *  - `_adjustment` — [ADR-0168 D3.2] the customer's `position_extension`
 *    beside the app's own list (`PositionAdjustmentSummary`): `status`
 *    (`none` / `adjusted` / `unreadable`), `adjusted`, `addedSets`,
 *    `removedSets` and `appPermissionSets`. Served only when the service
 *    describes it.
 *
 * Both are the security service's answer (`describePositionGrants`), which reads
 * them where the resolver enforces them — this step only places them, so the
 * Setup list cannot show a position granting other than what it grants.
 *
 * Opt-in, so every other reader of the list (pickers, the assignment pages)
 * pays no holder read. With no service, or one that predates the verb, or an
 * anonymous caller, the list is served undecorated: an absent description is
 * absent, ⛔ never a `0` or an empty set list. A REJECTION propagates: the
 * transport answers that fault, never a list whose counts were invented.
 */
async function describeMetaPositionList(sources: MetaListAnswerSources, list: any[]): Promise<any[]> {
    const service = await sources.resolveSecurityService();
    if (!service || typeof service.describePositionGrants !== 'function') return list;
    const caller = await sources.resolveCaller();
    if (!caller) return list;
    const names = list
        .map((it) => (it && typeof it === 'object' ? (it as { name?: unknown }).name : undefined))
        .filter((n): n is string => typeof n === 'string' && n !== '');
    const summaries = await service.describePositionGrants([...new Set(names)], caller);
    const byName = new Map<string, any>();
    for (const s of Array.isArray(summaries) ? summaries : []) {
        if (s && typeof s === 'object' && typeof (s as any).position === 'string') byName.set((s as any).position, s);
    }
    return list.map((it) => {
        const summary = it && typeof it === 'object' ? byName.get((it as any).name) : undefined;
        if (!summary) return it;
        return {
            ...it,
            _holderCount: typeof summary.holderCount === 'number' ? summary.holderCount : null,
            _grantedPermissionSets: Array.isArray(summary.permissionSets) ? summary.permissionSets : [],
            // [ADR-0168 D3.2] Only when the service describes it: absent is absent.
            ...(summary.adjustment && typeof summary.adjustment === 'object' ? { _adjustment: summary.adjustment } : {}),
        };
    });
}

/**
 * [objectstack#41280] The `permission` list's `?include=usage` step: each listed
 * permission set gains, as served decorations beside `_packageId`,
 *
 *  - `_usedByPositions` — the positions whose definition grants it in force;
 *  - `_holderCount` — how many distinct people it reaches in the caller's
 *    active organization, through those positions or a direct grant, or
 *    `null` when no count is a fact for this caller;
 *  - `_directHolderCount` — how many of them hold it by a personal exception:
 *    a direct grant an administrator gave, not one the platform maintains;
 *  - `_adjustment` — [ADR-0168 D3.3] the customer's `permission_extension`
 *    (`PermissionSetAdjustmentSummary`): `status` (`none` / `adjusted` /
 *    `unreadable`), the set in force (`composed`) and every cell with its
 *    source (`app` / `adjusted` / `added`) and, adjusted, the app's value.
 *    The item itself stays the app's original: Studio's read of the set is
 *    unchanged and read-only. Served only when the service describes it.
 *
 * All three are the security service's answer (`describePermissionSetUsage`),
 * read where the resolver enforces them; this step only places them. Opt-in,
 * absent-is-absent and fault-propagating exactly as the position list's
 * `?include=grants` step ({@link describeMetaPositionList}).
 */
async function describeMetaPermissionList(sources: MetaListAnswerSources, list: any[]): Promise<any[]> {
    const service = await sources.resolveSecurityService();
    if (!service || typeof service.describePermissionSetUsage !== 'function') return list;
    const caller = await sources.resolveCaller();
    if (!caller) return list;
    const names = list
        .map((it) => (it && typeof it === 'object' ? (it as { name?: unknown }).name : undefined))
        .filter((n): n is string => typeof n === 'string' && n !== '');
    const summaries = await service.describePermissionSetUsage([...new Set(names)], caller);
    const byName = new Map<string, any>();
    for (const s of Array.isArray(summaries) ? summaries : []) {
        if (s && typeof s === 'object' && typeof (s as any).permissionSet === 'string') byName.set((s as any).permissionSet, s);
    }
    return list.map((it) => {
        const summary = it && typeof it === 'object' ? byName.get((it as any).name) : undefined;
        if (!summary) return it;
        return {
            ...it,
            _usedByPositions: Array.isArray(summary.positions) ? summary.positions : [],
            _holderCount: typeof summary.holderCount === 'number' ? summary.holderCount : null,
            _directHolderCount: typeof summary.directHolderCount === 'number' ? summary.directHolderCount : null,
            // [ADR-0168 D3.3] Only when the service describes it: absent is absent.
            ...(summary.adjustment && typeof summary.adjustment === 'object' ? { _adjustment: summary.adjustment } : {}),
        };
    });
}

/**
 * [#20320] THE answer of one `/meta/:type` LIST read, after the store read —
 * one chain, called by both transports that serve that read.
 *
 * ## Why one chain
 *
 * `RestServer`'s `GET /meta/:type` ran every step below inline, and the runtime
 * dispatcher's `/meta` list branch — the only answer on a host that mounts just
 * the `${prefix}/*` catch-all — ran the per-caller gate (#20237), the object
 * mask and the doc slim, the slim comparing the RAW segment. So the dispatcher
 * listed every app for `?id=crm`, every view for `?object=lead`, doc bodies for
 * `/meta/docs`, docs with their `translations` maps and in no locale, labels
 * untranslated, and `api` declarations the runtime does not serve. Each
 * transport now hands its store's answer to THIS function: a step added here
 * reaches both, and `meta-list-projection-parity.test.ts` in
 * `@objectstack/runtime` drives every type × query parameter × caller through
 * both and holds the answers equal. ⛔ A list step is added HERE, never in a
 * transport — one added in one of them is the defect this closed, reopened.
 *
 * ## The steps, in `RestServer`'s order (unchanged)
 *
 *  1. `api` — the served-set face (#5224): only the declarations the endpoint
 *     matcher will serve, asked of the matcher itself. Exempt for an admitted
 *     `?preview=draft` (that surface answers what is PENDING). A matcher throw
 *     propagates: an unreadable store is never "nothing declared".
 *  2. THE per-caller list gate ({@link createMetaListReadGate}) — before `?id=`
 *     narrows (permission decides what exists for this caller; the filter
 *     narrows within it, never the reverse, ADR-0045 §3), and on the raw doc
 *     items, before the locale collapse (`_packageId` scopes membership).
 *  2a. [#29236] Every type — `?names=a,b` keeps the items of those names
 *     ({@link metaListNames}: an EMPTY value is refused `400
 *     VALIDATION_ERROR`; a name that matches nothing is simply absent, never a
 *     404). After the gate, by the rule step 3 keeps, and before the mask and
 *     the translation, so those run on the named items only. Each transport
 *     also hands the names to the store read (`GetMetaItemsRequest.names`), so
 *     the protocol filters before it decorates; this step is what holds the
 *     answer for a store that does not filter. Narrowing the gate's INPUT that
 *     way moves no verdict: every list gate judges an item on its own facts and
 *     on per-request facts (the books, the registered services and objects),
 *     never on which sibling items are listed. The doc list's verdicts are
 *     taken over the environment's doc corpus, the one `/meta/doc/:name`
 *     reads, never over the listed docs, so a listed doc's verdict is its
 *     by-name read's however the list read was narrowed.
 *  3. `app` — `?id=<app>` narrows to the app of that `name` (#7566); absent
 *     means no filter, and [#28548] an EMPTY value is refused (`400
 *     VALIDATION_ERROR`), never read as absent, as is a bracketed key
 *     (`?id[]=`, `?id[0]=`), never read as no filter; no match is an EMPTY
 *     list, never a 404.
 *  4. `view` — `?object=<object>` keeps the independent views bound to that
 *     object, sorted by `order` then `name` (the switcher); [#28548] an EMPTY
 *     value is refused (`400 VALIDATION_ERROR`), never read as absent, as is a
 *     bracketed key (`?object[]=`, `?object[0]=`), never read as no filter.
 *  4a. `form` — `?object=<object>` keeps the forms bound to that object,
 *     sorted by `name` (ADR-0159 D2); [#39612] an EMPTY value or a bracketed
 *     key is refused as step 4 refuses it.
 *  4b. [#39708, #40386] every other type whose items state their object in
 *     their own keys — ONE object at one key (`META_LIST_OBJECT_BINDINGS` in
 *     `./meta-list-object-filter.ts`), or none, several or the `'*'` wildcard
 *     (`META_LIST_OBJECT_STATEMENTS`: hook, flow, api, app, permission,
 *     translation, analytics_cube), asked of the segment's canonical type,
 *     `metaListObjectBindingType` — `?object=<object>` keeps the items that
 *     state that object (or the wildcard), in the list's order
 *     (`metaListItemBindsObject`); an EMPTY value or a bracketed key is
 *     refused as step 4 refuses it. On a type whose items reach no object, at
 *     any key or through the items they name (and on the object list, whose
 *     items are objects), `?object=` — and `?id=` on any ruled type but `app`
 *     — was refused before the read, by the list's recognition step
 *     (`metaListFilterNotServedRefusal`); a type whose items reach objects
 *     only through other items, or whose object is not on the listed item
 *     (`META_LIST_OBJECT_FILTER_UNRULED`), and a type in none of the tables,
 *     read neither step.
 *  5. `doc` — the ADR-0046 locale collapse (the request's own preference; the
 *     `translations` map is dropped whatever the locale).
 *  6. `doc` — the ADR-0046 content slim, unless `?include=content`.
 *  7. `object` — the ADR-0106 mask ({@link projectMetaObjectSchema} over the
 *     transport's {@link MetaListAnswerSources.resolveObjectMasker}), and the
 *     `private, no-store` an undetermined posture owes (D6 tier 2).
 *  7a. `action` — each entry as the object door's projection serves it to this
 *     caller ({@link projectMetaActionForCaller}, the same masker): an entry
 *     binding a field the caller cannot read, on the object its param names,
 *     is left out.
 *  8. `position` — `?include=grants`: each position as the resolver enforces
 *     it for a holder ({@link describeMetaPositionList}).
 *  8b. `permission` — `?include=usage`: each permission set by whom it
 *     reaches, as the resolver enforces it ({@link describeMetaPermissionList}).
 *  8a. [#36894] The store's `changedAt` (`GetMetaItemsResponseSchema`) keeps
 *     only the names of which every item the store listed is still listed
 *     ({@link withChangedAtOfListedNames}): the gate and the filters above
 *     leave items out, and the store's entry for a name is the latest of all
 *     its items, so it may be the time of one left out.
 *  9. The translation step ({@link translateMetaList}, reached through
 *     {@link MetaListAnswerSources.translateList}).
 *
 * Every step keys on the FOLDED `metaType`, and a step leaves a shape it does
 * not serve untouched. The input is never mutated. A gate or matcher input
 * that cannot be read REJECTS: the transport answers that fault, ⛔ never the
 * unfiltered list.
 */
export function createMetaListAnswer(
    sources: MetaListAnswerSources,
    request: MetaListRequest,
): (raw: unknown) => Promise<MetaListAnswer> {
    const { metaType, query } = request;
    return async (raw) => {
        let visible: unknown = raw;

        // 1. [#5224] The `api` served-set face.
        if (metaType === 'api' && !request.previewDrafts) {
            const list = metaItemsArray(visible);
            if (list.length > 0) {
                const candidate = await sources.resolveEndpointMatcher();
                if (!isEndpointMatchAuthority(candidate)) {
                    sources.notifyMissingEndpointMatcher('GET /meta/api');
                } else {
                    const served = await selectServedEndpoints(list, candidate, {
                        error: (message: string, meta?: unknown) =>
                            meta === undefined ? logError(message) : logError(message, meta),
                    });
                    // The STORED item is what this face answers with — its
                    // `_packageId` / `_provenance` / `_diagnostics` decorations
                    // are what the Studio list reads.
                    visible = withItems(visible, served.map((s) => s.item));
                }
            }
        }

        // 2. [#20237] THE per-caller list gate.
        {
            const list = listItemsOf(visible);
            if (list) {
                const judged = await createMetaListReadGate(sources, metaType)(list);
                if (judged !== list) visible = withItems(visible, judged);
            }
        }

        // 2a. [#29236] `?names=a,b`, on every type — after the gate, before
        // the mask and the translation. An EMPTY one is refused, never read as
        // absent ({@link metaListNames}).
        const names = metaListNames(query);
        if (names) {
            const list = listItemsOf(visible);
            if (list) {
                const wanted = new Set(names);
                const named = list.filter((it: any) => it && typeof it === 'object' && wanted.has(it.name));
                if (named.length !== list.length) visible = withItems(visible, named);
            }
        }

        // 3. [#7566] `?id=<app>`. [#28548] An EMPTY one is refused, never
        // read as absent (see {@link refuseEmptyListFilter}), and so is a
        // bracketed spelling of the key (see {@link refuseBracketedListFilter}).
        if (metaType === 'app') refuseBracketedListFilter(query, 'id', 'app', 'app');
        const appIdFilter = metaType === 'app' ? query?.id : undefined;
        if (appIdFilter === '') refuseEmptyListFilter('id', 'app', 'app');
        if (typeof appIdFilter === 'string') {
            const list = listItemsOf(visible);
            if (list) {
                visible = withItems(visible, list.filter(
                    (a: any) => a && typeof a === 'object' && a.name === appIdFilter,
                ));
            }
        }

        // 4. `?object=<object>` — the view switcher. [#28548] An EMPTY one is
        // refused, never read as absent (see {@link refuseEmptyListFilter}),
        // and so is a bracketed spelling of the key, as step 3's is.
        if (metaType === 'view') refuseBracketedListFilter(query, 'object', 'object', 'view');
        if (metaType === 'view' && query?.object === '') refuseEmptyListFilter('object', 'object', 'view');
        if (metaType === 'view' && query?.object) {
            const obj = String(query.object);
            const list = listItemsOf(visible);
            if (list) {
                visible = withItems(visible, list
                    .filter((v: any) => v && typeof v === 'object' && v.viewKind && v.object === obj)
                    .sort((a: any, b: any) =>
                        ((a.order ?? 0) as number) - ((b.order ?? 0) as number) ||
                        String(a.name).localeCompare(String(b.name))));
            }
        }

        // 4a. `?object=<object>` on `form` — [ADR-0159 D2] a form item is bound
        // to one object by `object` (named `OBJECT.KEY`), so the filter keeps
        // the forms of that object, as step 4 keeps a view's: an object no form
        // names answers the empty list. Without it the form list answered every
        // form with `200`, which a caller cannot tell from a filter that matched.
        // [#39612] An EMPTY one, and a bracketed spelling of the key, are
        // refused as step 4 refuses them, never read as no filter.
        if (metaType === 'form') refuseBracketedListFilter(query, 'object', 'object', 'form');
        if (metaType === 'form' && query?.object === '') refuseEmptyListFilter('object', 'object', 'form');
        if (metaType === 'form' && query?.object) {
            const obj = String(query.object);
            const list = listItemsOf(visible);
            if (list) {
                visible = withItems(visible, list
                    .filter((f: any) => f && typeof f === 'object' && f.object === obj)
                    .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name))));
            }
        }

        // 4b. [#39708, #40386] `?object=<object>` on every other type whose
        // items state their object in their own keys: ONE object at one key
        // (`META_LIST_OBJECT_BINDINGS`), or none, several or the `'*'`
        // wildcard (`META_LIST_OBJECT_STATEMENTS`), asked of the segment's
        // canonical type, so every spelling the list is read under narrows
        // alike: keeps the items that state that object (or the wildcard), in
        // the list's order, read off the listed item alone; an item that
        // states none, and an object no item names, answer the empty list. An
        // EMPTY one, and a bracketed spelling of the key, are refused as step
        // 4 refuses them. A type whose items reach no object refused the
        // parameter at the list's recognition step, before any read; an
        // unruled type (`META_LIST_OBJECT_FILTER_UNRULED`), and a type in none
        // of the tables, reach neither.
        const objectBoundType = metaListObjectBindingType(metaType);
        if (objectBoundType !== undefined) {
            refuseBracketedListFilter(query, 'object', 'object', objectBoundType);
            if (query?.object === '') refuseEmptyListFilter('object', 'object', objectBoundType);
            if (typeof query?.object === 'string') {
                const obj = query.object;
                const list = listItemsOf(visible);
                if (list) {
                    const bound = list.filter((it: unknown) => metaListItemBindsObject(objectBoundType, it, obj));
                    if (bound.length !== list.length) visible = withItems(visible, bound);
                }
            }
        }

        // 5. ADR-0046 i18n: collapse each doc to the request locale.
        if (metaType === 'doc') {
            const locale = sources.requestLocale();
            const { resolveDocLocale } = await import('@objectstack/spec/system');
            const list = listItemsOf(visible);
            if (list) {
                visible = withItems(visible, list.map((it: any) =>
                    it && typeof it === 'object' ? resolveDocLocale(it as any, locale) : it));
            }
        }

        // 6. ADR-0046: the doc list omits `content` unless `?include=content`.
        if (metaType === 'doc' && query?.include !== 'content') {
            const list = listItemsOf(visible);
            if (list) {
                visible = withItems(visible, list.map((it: any) => {
                    if (!it || typeof it !== 'object') return it;
                    const { content: _content, ...rest } = it;
                    return rest;
                }));
            }
        }

        // 7. [ADR-0106 D5(2)] The object mask, over the transport's posture resolver.
        let cacheControl: typeof META_UNDETERMINED_CACHE_CONTROL | undefined;
        if (metaType === 'object') {
            const list = metaItemsArray(visible);
            if (list.length > 0) {
                const masked = await maskMetaObjectList(await sources.resolveObjectMasker(), list);
                if (!masked.ok) return masked;
                visible = withItems(visible, masked.items);
                cacheControl = masked.cacheControl;
            }
        }

        // 7a. [ADR-0106 D1] `action` — each entry as the object door's
        //     projection serves it to this caller; a withheld one is left out.
        if (metaType === 'action') {
            const list = listItemsOf(visible);
            if (list && list.length > 0) {
                const projected = await projectMetaActionList(
                    metaActionProjectionSources(sources, await sources.resolveObjectMasker()), list,
                );
                if (!projected.ok) return projected;
                if (projected.items.length !== list.length) visible = withItems(visible, projected.items);
                cacheControl = projected.cacheControl;
            }
        }

        // 7b. [ADR-0106 D1 · #42472] `object_extension` — each item without the
        //     names this caller cannot read, judged on the object each belongs to.
        if (canonicalMetaUrlType(metaType) === OBJECT_EXTENSION_META_TYPE) {
            const list = listItemsOf(visible);
            if (list && list.length > 0) {
                const projected = await projectMetaObjectExtensionList(
                    metaActionProjectionSources(sources, await sources.resolveObjectMasker()), list,
                );
                if (!projected.ok) return projected;
                if (projected.items.length !== list.length || projected.items.some((item, i) => item !== list[i])) {
                    visible = withItems(visible, projected.items);
                }
            }
        }

        // 8. [#25333] `position` — `?include=grants`.
        if (metaType === 'position' && query?.include === 'grants') {
            const list = listItemsOf(visible);
            if (list && list.length > 0) {
                const described = await describeMetaPositionList(sources, list);
                if (described !== list) visible = withItems(visible, described);
            }
        }

        // 8b. [objectstack#41280] `permission` — `?include=usage`.
        if (metaType === 'permission' && query?.include === 'usage') {
            const list = listItemsOf(visible);
            if (list && list.length > 0) {
                const described = await describeMetaPermissionList(sources, list);
                if (described !== list) visible = withItems(visible, described);
            }
        }

        // 8a. [#36894] `changedAt` keys only the names no step above left an item of out.
        visible = withChangedAtOfListedNames(raw, visible);

        // 9. The translation step ({@link translateMetaList}, through the transport's entry).
        //    [#35707] A translation fault is said on the answer, as `translationWarning`.
        let translationWarning: string | undefined;
        const translated = await sources.translateList(metaType, visible, (warning) => { translationWarning = warning; });
        const data = withListTranslationWarning(translated, translationWarning);
        // 10. [#27627] The validator of what is served — over `data`, the
        //     list after every step above, never an earlier stage of it.
        return { ok: true, data, ...metaRepresentationCaching(data, cacheControl) };
    };
}

// ── THE item answer ───────────────────────────────────────────────────────────

/** Everything {@link createMetaItemAnswer} reads, supplied by the transport. */
export interface MetaItemAnswerSources extends MetaItemReadGateSources {
    /**
     * This request's locale ({@link metaRequestLocale} over the transport's own
     * request). The doc locale collapse asks it with no i18n service, so only
     * the request's own preference counts there.
     */
    requestLocale(i18n?: unknown): string | undefined;
    /**
     * The body step: {@link translateMetaEnvelope} over this transport's I/O,
     * handed the store's envelope, the served document and [#22250] the
     * caller's runtime view of it (`resolveObjectSchemaRuntimeView`), which the
     * port hands on as `translateMetaEnvelope`'s `runtimeDocument`. A port
     * rather than a call so each transport keeps ONE entry into it
     * (`RestServer.translateMetaEnvelope`).
     */
    translateEnvelope(
        envelope: Readonly<Record<string, unknown>>,
        document: unknown,
        runtimeDocument?: unknown,
    ): Promise<unknown>;
    /**
     * [ADR-0106 D1] This request's object-schema masker — the same port
     * {@link MetaListAnswerSources.resolveObjectMasker} is — asked only for an
     * `action` item, which the chain serves as the object door's projection
     * serves it ({@link projectMetaActionForCaller}).
     */
    resolveObjectMasker(): Promise<(objectName: string) => Promise<ObjectSchemaMaskPosture>>;
    /** [#47369] The engine's own list of references a delete clears, UNFILTERED: only {@link withClearedReferences} reads it. Optional: a transport that supplies none serves no list. */
    resolveClearedReferences?: ClearedReferencesSources['resolveClearedReferences'];
}

/** The request facts the item chain reads — no transport shape. */
export interface MetaItemRequest {
    /** The SINGULAR type (the caller folds `/meta/books/:name` once, at its boundary). */
    readonly metaType: string;
    readonly name: string;
    /**
     * The door's gate policy: `{ arms: 'all', app: 'gate' }` for the rendered
     * read (its `?preview=draft` included), {@link STORED_VERSION_DOOR_POLICY}
     * for the ADMITTED `?state=draft` read — the transport's own declaration,
     * made with its admission, ⛔ never re-read here.
     */
    readonly policy: MetaReadGatePolicy;
    /**
     * [ADR-0106 D2/D3] The caller's field-visibility posture for this item,
     * resolved by the transport BEFORE the fetch (`fetch → mask → send`), the
     * not-applicable passthrough for every type but `object`. A tier-3 fault is
     * the transport's to answer before it gets here.
     */
    readonly maskPosture: ObjectSchemaMaskPosture;
}

/**
 * What the item chain answers:
 *
 *  - `serve` — send `envelope` under `cacheControl` and `Vary:
 *    Accept-Language` (the body is translated per request):
 *    {@link META_UNDETERMINED_CACHE_CONTROL} with no `etag` on an ADR-0106 D6
 *    tier-2 posture, otherwise [#27627] `private, no-cache` and `etag`, the
 *    weak validator of `envelope` itself, after every step below;
 *  - `refuse` — the gate's {@link MetaItemReadRefusal} (`absent` included:
 *    nothing behind the name is the transport's own absence answer);
 *  - `mask-fault` — the projection left the schema with no field (D6), which
 *    the transport answers as its field-visibility fault for `object`.
 */
export type MetaItemAnswer =
    | { kind: 'serve'; envelope: unknown; cacheControl: string; etag?: string }
    | { kind: 'refuse'; refusal: MetaItemReadRefusal }
    | { kind: 'mask-fault'; object: string };

/**
 * [#20408] THE answer of one `/meta/:type/:name` read, after the store read —
 * one chain, called by both transports that serve that read.
 *
 * ## Why one chain
 *
 * `RestServer`'s plain read ran every step below inline, and the runtime
 * dispatcher's `/meta` item read — the only answer on a host that mounts just
 * the `${prefix}/*` catch-all — ran the per-caller gate (#20193) and the mask,
 * and nothing else. So the dispatcher served an item untranslated whatever
 * `Accept-Language` asked for, a doc with its whole `translations` map and in
 * no locale, an object schema with no `sortability`, no `Vary` header, and an
 * undetermined posture's schema with no `Cache-Control`. Each transport now
 * hands its store's envelope to THIS function: a step added here reaches both,
 * and `meta-list-projection-parity.test.ts` in `@objectstack/runtime` drives
 * every cell × query parameter × caller through both and holds the answers
 * equal. ⛔ An item step is added HERE, never in a transport.
 *
 * ## The steps, in `RestServer`'s order (unchanged)
 *
 *  1. Absence — an envelope with no `item` is `absent` (#18066), judged BEFORE
 *     the gate, so a name with nothing behind it can never be converted into
 *     the `403` #8013 reserves for an app the caller may not open.
 *  2. THE per-caller gate ({@link createMetaItemReadGate}) under the door's
 *     policy.
 *  3. `doc` — the ADR-0046 locale collapse (the request's own preference; the
 *     `translations` map is dropped whatever the locale).
 *  4. `object` — the ADR-0106 mask ({@link projectMetaObjectSchema}) under the
 *     posture resolved before the fetch.
 *  4a. `action` — the entry as the object door's projection serves it to this
 *     caller ({@link projectMetaActionForCaller}, over
 *     {@link MetaItemAnswerSources.resolveObjectMasker}); a withheld one is
 *     `absent`, the answer step 1 gives a name with nothing behind it.
 *  5. The body ({@link translateMetaEnvelope}, through the transport's entry):
 *     the translation, and `sortability` beside an object schema — derived
 *     from the caller's runtime view ([#22250] `resolveObjectSchemaRuntimeView`:
 *     a D4-exempt caller is served the definition whole, never a sort their
 *     own field permission refuses).
 *
 * The envelope is never mutated. A gate input that cannot be read REJECTS:
 * the transport answers that fault, ⛔ never the document.
 */
export function createMetaItemAnswer(
    sources: MetaItemAnswerSources,
    request: MetaItemRequest,
): (envelope: Readonly<Record<string, any>> | null | undefined) => Promise<MetaItemAnswer> {
    const { metaType, name, policy, maskPosture } = request;
    return async (envelope) => {
        // 1. [#18066] Absence. [ruling record 6787890900] An object the caller
        //    may not read is absent too, before the gate, exactly as a name
        //    with nothing behind it.
        let visible: any = envelope?.item;
        if (visible == null || maskPosture.kind === 'hidden') return { kind: 'refuse', refusal: { reason: 'absent' } };

        // 2. [#20156 · #20193] THE per-caller gate.
        const verdict = await createMetaItemReadGate(sources, metaType, name, [visible], policy)(visible);
        if (verdict.kind === 'refuse') return verdict;
        visible = verdict.document;

        // 3. ADR-0046 i18n: collapse the doc to the request locale.
        if (metaType === 'doc' && visible) {
            const { resolveDocLocale } = await import('@objectstack/spec/system');
            visible = resolveDocLocale(visible as any, sources.requestLocale());
        }

        // 4. [ADR-0106 D1/D5(1)] The mask, under the posture resolved before the
        //    fetch — related [#21884] to the objects this document's action params
        //    read through `objectOverride`, which only the fetched document names.
        const masked = projectMetaObjectSchema(await relateObjectSchemaMaskPosture(maskPosture, visible), visible);
        if (!masked.ok) return { kind: 'mask-fault', object: name };
        visible = masked.document;

        // 4a. [ADR-0106 D1] `action` — served as the object door's projection
        //     serves it to this caller; a withheld one is answered `absent`,
        //     exactly as a name with nothing behind it (step 1).
        let cacheControl = masked.cacheControl;
        if (metaType === 'action') {
            const projected = await projectMetaActionItem(sources, visible);
            if (projected.kind === 'withhold') return { kind: 'refuse', refusal: { reason: 'absent' } };
            if (projected.kind === 'fault') return { kind: 'mask-fault', object: projected.object };
            cacheControl ??= projected.cacheControl;
        }

        // 4b. [ADR-0106 D1 · #42472] `object_extension` — served without the
        //     names this caller cannot read, judged on the object each belongs
        //     to. The validator below is over the served body, so it varies
        //     with what was withheld. An extension of an object this caller is
        //     not served is answered `absent`, as step 1 answers that object.
        if (canonicalMetaUrlType(metaType) === OBJECT_EXTENSION_META_TYPE) {
            const projected = await projectMetaObjectExtensionItem(sources, visible);
            if (projected.kind === 'withhold') return { kind: 'refuse', refusal: { reason: 'absent' } };
            if (projected.kind === 'fault') return { kind: 'mask-fault', object: projected.object };
            visible = projected.document;
        }

        // 5. The body — translation, and `sortability` beside an object schema,
        //    over [#22250] the caller's runtime view of what step 4 serves.
        const runtime = await resolveObjectSchemaRuntimeView(visible, maskPosture);
        const served = await withClearedReferences(sources, request, envelope,
            await sources.translateEnvelope(envelope ?? {}, visible, runtime.document));
        // 6. [#27627] The validator of what is served — over `served`, never an earlier stage of it.
        return { kind: 'serve', envelope: served, ...metaRepresentationCaching(served, cacheControl) };
    };
}

/** [#34247] A holder a `not-held-by-qualifier` refusal names, as {@link MetaHolderItemReader} reads it. */
export type MetaHolderCandidate = { kind: 'package'; packageId: string } | { kind: 'environment' };

/**
 * [#34247] How {@link gateHolderNamingRefusal} reads one holder's item: the
 * transport's own by-name read of the name at that holder's address — a
 * package holder at `?package=<packageId>`, the environment's own item at the
 * address that names no package — answering the served `item` (or
 * `null`/`undefined` when that address serves none). A rejection is a gate
 * input that cannot be read: the gate fails closed (see
 * {@link gateHolderNamingRefusal}).
 */
export type MetaHolderItemReader = (holder: MetaHolderCandidate) => Promise<unknown>;

/**
 * [ruling 6917064203 on #34398 · #34247] The read gate answers before the
 * `not-held-by-qualifier` refusal names any holder. An exact `?package=X` read
 * of a name X holds no item of, while another holder holds it, is refused by
 * the protocol `409 RESOURCE_CONFLICT` `not-held-by-qualifier` with the
 * holders as its candidates. For a `doc` and a `view`, that refusal is
 * answered only to a caller the type's own read gate admits; a caller the gate
 * refuses is answered the gate's own refusal instead, which names no holder:
 *
 *  - `doc`: the ADR-0046 §6.7 docs audience, `401 UNAUTHENTICATED` /
 *    `403 PERMISSION_DENIED`. The doc arm of {@link createMetaItemReadGate}
 *    judges a doc by its NAME (its effective audience over the books that
 *    claim the name), so the judgment needs no holder's item.
 *  - `view`: the list view audience ({@link filterViewForUser}), `403
 *    PERMISSION_DENIED`. A view is judged by its body, so EVERY holder the
 *    refusal names — each package and the environment — is read through
 *    `readHolderItem` and judged by the view arm; the gate's refusal of any
 *    one of them is the answer. A candidate of any other kind cannot be read
 *    at an address of its own, so it fails closed, as a read that rejects.
 *
 * Any other thrown value, and any other type, is `undefined`: the transport
 * answers the thrown value as it did. A gate input that cannot be read
 * REJECTS, as the gate always does, and a holder read that rejects is
 * rethrown as a fault that names no holder: the transport answers that fault,
 * never the refusal.
 *
 * One function, called by both transports' plain read and `/layers` read.
 */
export async function gateHolderNamingRefusal(
    sources: MetaItemReadGateSources,
    metaType: string,
    name: string,
    policy: MetaReadGatePolicy,
    thrown: unknown,
    readHolderItem: MetaHolderItemReader,
): Promise<Extract<MetaItemReadRefusal, { reason: 'docs-audience' | 'audience-permission' }> | undefined> {
    if (metaType !== 'doc' && metaType !== 'view') return undefined;
    const refusal = (thrown as { refusal?: { reason?: unknown; candidates?: unknown } } | null | undefined)?.refusal;
    if (refusal?.reason !== 'not-held-by-qualifier') return undefined;
    if (metaType === 'doc') {
        const named = { name };
        const verdict = await createMetaItemReadGate(sources, metaType, name, [named], policy)(named);
        return verdict.kind === 'refuse' && verdict.refusal.reason === 'docs-audience' ? verdict.refusal : undefined;
    }
    const candidates = Array.isArray(refusal.candidates) ? refusal.candidates as unknown[] : [];
    const items: unknown[] = [];
    for (const candidate of candidates) {
        const holder = holderCandidateOf(candidate);
        if (holder === undefined) {
            throw new Error(`A holder of the ${metaType} "${name}" cannot be read at an address of its own, so its read gate cannot be judged.`);
        }
        try {
            items.push(await readHolderItem(holder));
        } catch {
            throw new Error(`A holder of the ${metaType} "${name}" could not be read, so its read gate cannot be judged.`);
        }
    }
    const judge = createMetaItemReadGate(sources, metaType, name, items, policy);
    for (const item of items) {
        const verdict = await judge(item);
        if (verdict.kind === 'refuse' && verdict.refusal.reason === 'audience-permission') return verdict.refusal;
    }
    return undefined;
}

/** A refusal candidate as {@link MetaHolderItemReader} reads it, or `undefined` for a kind with no address of its own. */
function holderCandidateOf(candidate: unknown): MetaHolderCandidate | undefined {
    const c = candidate as { kind?: unknown; packageId?: unknown } | null | undefined;
    if (c?.kind === 'package' && typeof c.packageId === 'string' && c.packageId !== '') return { kind: 'package', packageId: c.packageId };
    if (c?.kind === 'environment') return { kind: 'environment' };
    return undefined;
}

// ── THE layered answer ────────────────────────────────────────────────────────

/**
 * [#5882 · #20478] Does this query ask for the layered view through its
 * DEPRECATED spelling, `GET /meta/:type/:name?layers=<value>`? Any value but
 * the empty string does (`?layers=true`, `?layers=1`, `?layers=false` alike);
 * `?layers=` alone, and no `layers` at all, are the plain read.
 *
 * The one parse both transports ask, so a value cannot be the layered view on
 * one and the plain read on the other. A caller that asks is served the layered
 * view only where the protocol has one (`getMetaItemLayered`); elsewhere the
 * flag is the plain read, as it always was on `RestServer`.
 */
export function wantsMetaItemLayers(query: Readonly<Record<string, unknown>> | undefined): boolean {
    return query?.layers !== undefined && query?.layers !== '';
}

/**
 * [#5882 · #20478] The headers every answer of the deprecated
 * `?layers=` spelling carries: RFC 9745 `Deprecation`, and RFC 8288 `Link`
 * naming the successor `GET /meta/:type/:name/layers` — the pairing
 * `versioning.zod.ts` describes for retiring API versions, applied to a
 * retiring query flag. No `Sunset` date: the hard cut-off is a maintainer call,
 * and an invented date is worse than none.
 *
 * `itemPath` is the path the transport serves this item read at — the successor
 * is that path plus `/layers`. A transport that cannot say where it is mounted
 * passes `undefined` and advertises the deprecation alone: a `Link` naming a
 * path this host may not serve is a machine-readable surface that lies (AGENTS.md
 * 〈Route & surface ownership〉 rule 4).
 */
export function metaItemLayersDeprecationHeaders(
    itemPath: string | undefined,
): { Deprecation: 'true'; Link?: string } {
    return itemPath === undefined
        ? { Deprecation: 'true' }
        : { Deprecation: 'true', Link: `<${itemPath}/layers>; rel="successor-version"` };
}

/**
 * The layers a layered answer carries, in the order the gate judges them: `effective` first — it is what the plain read serves, so its refusal is the plain read's own.
 * [#29814] `draft` last: the pending draft row as stored, present only when the transport admitted its caller to pending drafts and asked for it.
 */
const META_ITEM_LAYERS = ['effective', 'code', 'overlay', 'draft'] as const;

/** The layers in the order the ADR-0106 mask projects them. */
const META_ITEM_MASKED_LAYERS = ['code', 'overlay', 'effective', 'draft'] as const;

/**
 * [#29814] The layers an answer may leave out: absent means "not served", so the
 * mask never writes the key in. The other three are always on the answer.
 */
const META_ITEM_OPTIONAL_LAYERS: ReadonlySet<string> = new Set(['draft']);

/** The request facts the layered chain reads — no transport shape. */
export interface MetaLayeredRequest {
    /** The SINGULAR type (the caller folds `/meta/apps/:name` once, at its boundary). */
    readonly metaType: string;
    readonly name: string;
    /**
     * [ADR-0048] The `?package=` scope the transport read the layers under,
     * absent for none. The same name can be stored in two packages, so the
     * owner step 1b asks about is the one this scope resolves.
     */
    readonly packageId?: string;
    /**
     * [#28337] The bundle member selector the transport read the layers at
     * (`?member=`, `metaMemberSelector`), absent for the canonical member: the
     * address step 1c asks about is the member the layers are of.
     */
    readonly member?: string;
    /**
     * [ADR-0106 D2/D3] The caller's field-visibility posture for this item,
     * resolved by the transport BEFORE the read, the not-applicable passthrough
     * for every type but `object`. A tier-3 fault is the transport's to answer
     * before it gets here.
     */
    readonly maskPosture: ObjectSchemaMaskPosture;
}

/**
 * What the layered chain answers:
 *
 *  - `serve` — send `layered`, under `cacheControl` when it owes one
 *    ({@link META_UNDETERMINED_CACHE_CONTROL}, ADR-0106 D6 tier 2). No `Vary`:
 *    the layered view is not translated;
 *  - `refuse` — `absent` for a name with no layer behind it (#20507), or the
 *    gate's {@link MetaItemReadRefusal} for a layer the caller may not read
 *    (`absent` included: an unpublished app to a non-builder), one answer for
 *    both;
 *  - `mask-fault` — a layer's projection left the schema with no field (D6),
 *    which the transport answers as its field-visibility fault.
 */
export type MetaLayeredAnswer =
    | { kind: 'serve'; layered: unknown; cacheControl?: typeof META_UNDETERMINED_CACHE_CONTROL }
    | { kind: 'refuse'; refusal: MetaItemReadRefusal }
    | { kind: 'mask-fault'; object: string };

/**
 * [#5882 · #20156 · #20478] THE answer of the layered view — the three-layer
 * diagnostic projection (`code` / `overlay` / `effective`) declared by
 * `GetMetaItemLayeredResponseSchema` — after the store read, on both of its
 * spellings (`GET /meta/:type/:name/layers`, and the deprecated `?layers=` flag
 * on the item read), on both transports.
 *
 * ## Why one chain
 *
 * `RestServer` served both spellings through one private helper, and the
 * runtime dispatcher — the only answer on a host that mounts just the
 * `${prefix}/*` catch-all — served neither: the route answered a located
 * `404 ROUTE_NOT_FOUND`, and the flag answered the PLAIN read's
 * `{ type, name, item }` with a `200`, so a client reading `overlay` or
 * `effective` there read `undefined`, and an author was served the app pruned
 * where ruling 5856774816 serves it whole. Everything the helper did after the
 * read moved here, unchanged, and each transport hands its read's answer to
 * THIS function. ⛔ A step is added HERE, never in a transport — one added in
 * one of them is the defect this closed, reopened.
 * `meta-list-projection-parity.test.ts` in `@objectstack/runtime` drives both
 * spellings through both transports.
 *
 * The read stays each transport's, environment → code (ADR-0131 D6: the
 * `/meta` doors name no organization) with its `?package=` scope (ADR-0048),
 * exactly as the item read's ({@link createMetaItemAnswer}).
 *
 * Not translated and not cached, both deliberately: this is a diagnostic view of
 * what is STORED at each layer, so locale-collapsing it (or serving it from the
 * published-value cache) would misreport the thing being diagnosed.
 *
 * ## The steps, in `RestServer`'s order
 *
 *  1. [#20507] Absence — an answer with no layer present is `absent`, judged
 *     BEFORE the gate, exactly as the plain read judges an envelope with no
 *     `item` ({@link createMetaItemAnswer} step 1). ADR-0045 §3: "Hidden"
 *     means externally unobservable. The gate answers an unpublished app to a
 *     non-builder as `absent`, so a name with nothing behind it must get that
 *     same answer. The protocol answered it `200` with every layer `null`, and
 *     that difference told a member which unpublished apps exist. The
 *     protocol's `effective` is never null while another layer is present, so
 *     this is the name resolving to nothing at all, for every caller.
 *  1b. [#7557, #24210] A disabled package's item — every type the by-name
 *     read withholds for it — is that same `absent`: the list read omits it
 *     and the by-name read answers it as a name with nothing behind it, so
 *     both spellings on both transports take the missing name's exit. Asked
 *     of {@link MetaItemReadGateSources.isItemOfDisabledPackage}, BEFORE the
 *     gate, so an author who may write the item is not served it whole
 *     either. An object is the protocol's own `OBJECT_PACKAGE_DISABLED`
 *     refusal, thrown by the read before this chain; which other types are
 *     hidden is the plain read's decision, never restated here. The
 *     protocol's layered read keeps serving every layer, because
 *     its resolution readers (the security catalog echo, the
 *     packaged-permission-set lock gate) need them: the door answers here.
 *  1c. [#28337, ADR-0048] A name two or more packages hold, read naming no
 *     package, is refused with the package-less writes' own refusal — `409
 *     RESOURCE_CONFLICT`, naming the holders, with the `?package=`
 *     prescription — asked of
 *     {@link MetaItemReadGateSources.packagelessLayeredReadRefusal} (the
 *     protocol's judge over the rows the save and the delete read) and THROWN,
 *     so each transport answers it through the catch its own save door answers
 *     that refusal through: one envelope per transport for one ambiguity. The
 *     protocol's layered read named no package picked one holder's stack
 *     silently. BEFORE the gate, so the answer never depends on which holder
 *     that pick met; for the same reason the read refuses, exactly where the
 *     writes refuse, on every type. Same producer rule as 1b: the protocol's
 *     layered read keeps serving its resolution readers; the door answers
 *     here.
 *  2. [#20156] THE per-caller gate on EVERY present layer, `effective` first
 *     (it is what the plain read serves, so its refusal is the plain read's
 *     own), under {@link STORED_VERSION_DOOR_POLICY}: per-caller arms only
 *     (these are STORED versions, which Studio's designer loads and saves
 *     back), and ruling 5856774816 — a caller who may write the item reads
 *     every layer whole, and any other caller who may open it reads each layer
 *     pruned, exactly as the plain read prunes it. ⚠️ So the transport's
 *     {@link MetaReadGateAudienceSources.resolveCaller} MUST carry
 *     {@link MetaReadGateCaller.mayWriteItem} — its own save door's admission;
 *     absent reads as `false` (every caller pruned). Every layer is judged
 *     before any is served, so a refusal sends nothing of the others.
 *  3. [ADR-0106 D5(4)] The mask on every layer — each is a full object schema —
 *     through {@link projectMetaObjectSchema} under the posture resolved before
 *     the read, and the `private, no-store` an undetermined posture owes.
 *  3a. [ADR-0106 D1] `action` — every present layer as the object door's
 *     projection serves it to this caller ({@link projectMetaActionForCaller},
 *     over {@link MetaItemAnswerSources.resolveObjectMasker}; a layer that
 *     names no `objectName` is judged on the one another layer names). Any
 *     layer withheld answers the read `absent`, as step 1 answers a name with
 *     nothing behind it.
 *
 * [#29814] `draft` — the pending draft row as stored
 * (`GetMetaItemLayeredResponseSchema.draft`) — is a layer like the other three
 * for every step above: it counts for step 1's presence (an admitted author's
 * never-published item is its draft), the gate judges it under the same
 * stored-version policy, and the mask projects it. It reaches this chain only
 * when the transport asked the protocol for it, which each transport does only
 * for a caller its draft-read admission (`mayReadPendingDrafts`) admits; for
 * any other caller the answer carries no `draft` key, so it says nothing about
 * whether a draft exists. The mask never writes an absent `draft` key in.
 *
 * The protocol's answer is never mutated. A layer the gate or the mask leaves as
 * it was is served as it was, and every other key of the answer
 * (`overlayScope`, `_diagnostics`, the ADR-0010 protection envelope) rides
 * through untouched. A gate input that cannot be read REJECTS: the transport
 * answers that fault, ⛔ never a layered view with a layer missing.
 */
export function createMetaLayeredAnswer(
    sources: MetaItemReadGateSources & Pick<MetaItemAnswerSources, 'resolveObjectMasker'>,
    request: MetaLayeredRequest,
): (layered: unknown) => Promise<MetaLayeredAnswer> {
    const { metaType, name, packageId, member, maskPosture } = request;
    return async (raw) => {
        const layered = raw as Record<string, unknown> | null | undefined;
        const present = META_ITEM_LAYERS.filter((layer) => layered?.[layer] != null);

        // 1. [#20507] Absence — ADR-0045 §3: a name with no layer behind it is
        //    the plain read's absence, answered before the gate. [ruling record
        //    6787890900] So is an object the caller may not read.
        if (present.length === 0 || maskPosture.kind === 'hidden') return { kind: 'refuse', refusal: { reason: 'absent' } };

        // 1b. [#7557, #24210] A disabled package's item is that same absence,
        //     for every caller: before the gate, so no author is served it.
        if (metaType !== 'object'
            && await sources.isItemOfDisabledPackage?.({
                type: metaType, name, ...(packageId ? { packageId } : {}), ...(member !== undefined ? { member } : {}),
            }) === true) {
            return { kind: 'refuse', refusal: { reason: 'absent' } };
        }

        // 1c. [#28337] A name several packages hold, naming none: the
        //     package-less writes' refusal, thrown to the transport's catch.
        if (!packageId) {
            const ambiguity = await sources.packagelessLayeredReadRefusal?.({
                type: metaType, name, ...(member !== undefined ? { member } : {}),
            });
            if (ambiguity) throw ambiguity;
        }

        // 2. [#20156] THE per-caller gate, on every present layer.
        const served = new Map<string, unknown>();
        {
            const judge = createMetaItemReadGate(
                sources, metaType, name, present.map((layer) => layered![layer]), STORED_VERSION_DOOR_POLICY,
            );
            for (const layer of present) {
                const verdict = await judge(layered![layer]);
                if (verdict.kind === 'refuse') return verdict;
                served.set(layer, verdict.document);
            }
        }

        // 3. [ADR-0106 D5(4)] The mask, on every layer — under one posture
        //    related [#21884] over every layer, so each object an `objectOverride`
        //    param names is asked about once.
        const maskedLayers = META_ITEM_MASKED_LAYERS.filter(
            (layer) => !META_ITEM_OPTIONAL_LAYERS.has(layer) || (layered != null && layer in layered),
        );
        const layerDocuments = maskedLayers.map((layer) => (served.has(layer) ? served.get(layer) : layered?.[layer]));
        const layerPosture = await relateObjectSchemaMaskPosture(maskPosture, ...layerDocuments);
        let cacheControl: typeof META_UNDETERMINED_CACHE_CONTROL | undefined;
        for (const layer of maskedLayers) {
            const document = served.has(layer) ? served.get(layer) : layered?.[layer];
            const masked = projectMetaObjectSchema(layerPosture, document);
            if (!masked.ok) return { kind: 'mask-fault', object: name };
            cacheControl ??= masked.cacheControl;
            if (masked.document !== document) served.set(layer, masked.document);
        }

        // 3a. [ADR-0106 D1] `action` — every present layer as the object door's
        //     projection serves it to this caller; any layer withheld answers
        //     the whole read `absent`, the answer step 1 gives a name with
        //     nothing behind it, ⛔ never a layered view with a layer missing.
        if (metaType === 'action') {
            const actionSources = metaActionProjectionSources(sources, await sources.resolveObjectMasker());
            const layerOwner = present.map((layer) => metaActionOwnerName(served.get(layer))).find((owner) => owner !== undefined);
            for (const layer of present) {
                const document = served.get(layer);
                const projected = await projectMetaActionForCaller(
                    actionSources, document, metaActionOwnerName(document) ?? layerOwner,
                );
                if (projected.kind === 'withhold') return { kind: 'refuse', refusal: { reason: 'absent' } };
                if (projected.kind === 'fault') return { kind: 'mask-fault', object: projected.object };
                cacheControl ??= projected.cacheControl;
            }
        }

        // 3b. [ADR-0106 D1 · #42472] `object_extension` — every present layer
        //     without the names this caller cannot read; any layer extending an
        //     object this caller is not served answers the whole read `absent`,
        //     ⛔ never a layered view with a layer missing.
        if (canonicalMetaUrlType(metaType) === OBJECT_EXTENSION_META_TYPE) {
            const extensionSources = metaActionProjectionSources(sources, await sources.resolveObjectMasker());
            for (const layer of present) {
                const document = served.get(layer);
                const projected = await projectMetaObjectExtensionForCaller(extensionSources, document);
                if (projected.kind === 'withhold') return { kind: 'refuse', refusal: { reason: 'absent' } };
                if (projected.kind === 'fault') return { kind: 'mask-fault', object: projected.object };
                if (projected.document !== document) served.set(layer, projected.document);
            }
        }

        let answer: unknown = raw;
        if (layered && typeof layered === 'object') {
            const replaced: Record<string, unknown> = { ...layered };
            for (const [layer, document] of served) replaced[layer] = document;
            answer = replaced;
        }
        return cacheControl ? { kind: 'serve', layered: answer, cacheControl } : { kind: 'serve', layered: answer };
    };
}

// ── THE book tree ─────────────────────────────────────────────────────────────

/** Everything {@link createMetaBookTreeAnswer} reads, supplied by the transport. */
export interface MetaBookTreeSources
    extends MetaReadGateAudienceSources, Pick<MetaListTranslationSources, 'resolveI18nService'>,
        Partial<Pick<MetaListTranslationSources, 'resolveProtocol'>> {
    /**
     * One list read of `type` for the tree: env-wide, or the list of one package
     * where `packageId` names it (ADR-0048). The answer decides which reads name
     * the request's package ({@link createMetaBookTreeAnswer}, steps 1 and 2);
     * the transport passes the argument on. A THROW propagates: an unreadable
     * book list is never "no book", nor an unreadable doc list "no page".
     */
    listTreeInput(type: 'book' | 'doc', packageId: string | undefined): Promise<unknown>;
    /** This request's locale, as {@link MetaItemAnswerSources.requestLocale} reads it. */
    requestLocale(i18n?: unknown): string | undefined;
    /**
     * The environment this request resolved to, asked only when the book
     * names a doc it does not reach or lists a doc it does not open, so the
     * diagnostic names it and each environment is told
     * ({@link warnUnreachedBookDocs}, {@link warnUnopenedBookDocs}). Absent, or an
     * answer that is not a string: the line names no environment.
     */
    resolveEnvironmentId?(): Promise<unknown>;
}

/**
 * What the tree route answers: the tree to send, or the ADR-0046 §6.7 refusal —
 * `401 UNAUTHENTICATED` to an anonymous caller, `403 PERMISSION_DENIED`
 * otherwise — each transport writes on its own wire.
 */
export type MetaBookTreeAnswer =
    | { ok: true; tree: ResolvedBook }
    | { ok: false; refusal: Extract<MetaItemReadRefusal, { reason: 'docs-audience' }> };

/**
 * [ADR-0046 §6 · #20408] THE answer of `GET /meta/book/:name/tree` — a book
 * spine resolved against the docs that exist NOW into a rendered tree
 * (membership is DERIVED, never stored — §6.2.1), on both transports.
 *
 * ## Why here
 *
 * `RestServer` served the route; the runtime dispatcher had no such route at
 * all, so a dispatcher-only host answered `404 ROUTE_NOT_FOUND` to a signed-in
 * caller and `401` to an anonymous reader of a `public` book — the reader the
 * route exists for. It is a ROUTE, not a projection, but everything it does is
 * a read and a pure resolution, so the whole handler moved here, unchanged, and
 * each transport supplies only its I/O.
 *
 * ## The steps
 *
 *  1. Every book of the environment, audience-shaped, and THE
 *     {@link DocsAudience} over them — one resolution, the docs reads' own,
 *     with or without `?package=`.
 *  2. The book the name names: a declared book, else the implicit per-package
 *     book (§6.4). `?package=` picks the book, among that package's own books
 *     (a book name is unique only within a package, ADR-0048), and does nothing
 *     else: it scopes no other read, so the tree of one book is the same with
 *     and without it.
 *  3. §6.7 — the book's OWN audience gates the whole tree: anonymous →
 *     `public` only; `{ permissionSet }` → the caller must hold the named set
 *     (fail closed when holdings cannot be resolved, ADR-0049).
 *  4. Every doc of the environment, collapsed to the request's locale and
 *     reduced to the header the tree renders. Which packages' docs a group takes
 *     is the group's own rule (`package`, else the book's package), asked by the
 *     resolver: a list narrowed to the request's package leaves a group that
 *     names another package empty.
 *  5. [#26690] The book itself in the request's locale — its `label` and each
 *     group's `label` from the bundle's `books` group — through
 *     {@link translateMetaDocument}, the table every `/meta/book` read
 *     translates through, so the tree and the list the console's sidebar
 *     draws cannot disagree ([#30062] its packaged base and its pair's
 *     translations included, over the transport's `resolveProtocol`).
 *     Translated AFTER the gate: the audience is judged on the book as
 *     stored, and a label is not an access input.
 *  6. The tree, its ENTRIES narrowed by each doc's effective audience, so a
 *     reader never sees an entry that would refuse them on fetch.
 */
export async function createMetaBookTreeAnswer(
    sources: MetaBookTreeSources,
    request: { readonly name: string; readonly packageId?: string },
): Promise<MetaBookTreeAnswer> {
    const { resolveDocLocale } = await import('@objectstack/spec/system');
    const locale = sources.requestLocale();
    const [books, among] = await Promise.all([
        sources.listTreeInput('book', undefined).then(audienceBooksOf),
        request.packageId ? sources.listTreeInput('book', request.packageId).then(audienceBooksOf) : undefined,
    ]);
    const audience = await resolveDocsAudience(sources, books);
    const book = audience.bookNamed(request.name, among);
    if (!audience.admitsBook(book)) {
        return { ok: false, refusal: await docsAudienceRefusal(sources, audience.caller, bookGateKind(book)) };
    }
    const docs = metaItemsArray(await sources.listTreeInput('doc', undefined))
        .map((d: any) => (d && typeof d === 'object' ? resolveDocLocale(d, locale) : d))
        .map((d: any) => ({
            name: d.name,
            label: d.label,
            description: d.description,
            order: d.order,
            group: d.group,
            tags: d.tags,
            packageId: d._packageId,
        }));
    // [#30062] The book's packaged base and its pair's translations, as the
    // `/meta/book` list the sidebar draws reads them, so the two never disagree
    // on a pair's override. A transport that supplies no protocol gets the
    // catalog alone, as before.
    const served = await translateMetaDocument(
        { ...sources, resolveProtocol: sources.resolveProtocol ?? (async () => undefined) },
        'book',
        book,
    );
    let unreached: readonly UnreachedBookDoc[] = [];
    let unopened: readonly UnopenedBookDoc[] = [];
    const tree = audience.readableTree(
        served as typeof book, docs, undefined, (u) => { unreached = meantForBook(u, book, books); }, (u) => { unopened = u; });
    if (unreached.length > 0 || unopened.length > 0) {
        const environmentId = await sources.resolveEnvironmentId?.().catch(() => undefined);
        const named = typeof environmentId === 'string' ? environmentId : undefined;
        warnUnreachedBookDocs(named, book.name, unreached);
        warnUnopenedBookDocs(named, book.name, unopened);
    }
    return { ok: true, tree };
}
