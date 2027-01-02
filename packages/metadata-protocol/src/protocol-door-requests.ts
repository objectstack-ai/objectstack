// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#25467 E0] Part of the module preamble of `protocol.ts`, moved here verbatim: the request
// shapes of the four single-item doors (save, publish, rollback, delete).
//
// A MOVE, not a redesign: every declaration below is byte-identical to the text that stood
// above `ObjectStackProtocolImplementation`; only the imports and the export list at the foot
// are new. `protocol.ts` re-exports what it exported.
import { type MetadataAuthoringClient, type MetadataAuthoringSurface } from '@objectstack/spec/api';
import type { MetadataWriteFace } from './protocol-write-face.js';

/*
 * [#28355] The request shapes of the four single-item doors. Each door is a
 * public wrapper (refusal audit) over a private body, and both read the shape
 * from here: a private member's type is not published, so a wrapper typed off
 * its body would publish an untyped `request`. Deliberately not exported — the
 * published signatures are what they were, under these local names.
 */

/** The request of {@link ObjectStackProtocolImplementation.saveMetaItem}. */
type SaveMetaItemRequest = {
    type: string, name: string, item?: any, parentVersion?: string | null, storedParentVersion?: string | null, actor?: string, force?: boolean, mode?: 'draft' | 'publish', packageId?: string | null, source?: string, writeFace?: MetadataWriteFace, surface?: MetadataAuthoringSurface, client?: MetadataAuthoringClient,
    /**
     * [#30255] The grant keys of a `permission` item that this save copies
     * verbatim from a set that already holds them — the permission-set clone
     * door's copy. Not this write's grants, so the unknown-grant refusal does
     * not judge them, exactly as it does not judge a re-save's grants the set
     * already holds. Set by server code only; no HTTP door forwards it.
     */
    inheritedGrantObjects?: readonly string[],
    /**
     * [#45229] Every object extension the same request writes into the package:
     * the install's file. An `object_extension` item is judged with them in
     * place, the ones written after it too, so a roll-up may read a field that
     * the file adds to the other object. Read by step 8c of
     * `objectExtensionItemRefusal` and by `summaryReadSaveRefusal`. Set by server code only; no HTTP door
     * forwards it.
     */
    requestObjectExtensions?: readonly unknown[],
    /**
     * [ADR-0070 D1, ruling record 7408558495 (A2)] The `external.credentialsRef`
     * the datasource admin door has just minted for this write by sealing a
     * secret (`POST /api/v1/datasources`, its `PATCH` with a secret, and the
     * credential migration). Read by the own-reference judge alone
     * ({@link datasourceCredentialsRefSaveRefusal}): a `datasource` body naming
     * exactly this reference passes when no other stored datasource row holds
     * it. Every other judge still runs, the package-less create judgment
     * included, and `source` stays unset. Set by server code only; no HTTP or
     * MCP door forwards it.
     */
    mintedCredentialsRef?: string,
    /**
     * [#38174, ruling 7380917604 (A)] The fifth named exemption from the
     * package-less create refusal: a create the organization-ownership
     * ceremony (`os migrate organization-ownership --apply`) makes when it
     * converts rows stored before the upgrade (an organization's authored
     * positions and permission sets, and a promoted email template). Read by
     * the create judgment ({@link packagelessCreateRefusal}) and the held-name
     * refusal (`protocol-held-name.ts`: the ceremony writes the definitions of
     * rows that already have holders); no other gate branches on it, and `source` stays unset, so every validation still
     * judges the save. Set by server code only; no HTTP door forwards it.
     */
    packagelessCreateProvenance?: 'organization-ownership-ceremony',
    /**
     * This save carries over a body that is stored or packaged already, whoever
     * wrote it: an install states it also when the file is the installer's own.
     * Two uses:
     *
     *  - Any type: it writes back an item the same step removed from another
     *    address (the package move-in), and creates none. Read by the held-name
     *    refusal (`protocol-held-name.ts`) and by the per-save announcement of
     *    a position, which stands down: the step runs in one transaction, and
     *    its door announces once after it.
     *  - An `object` or `object_extension` only (`carriedObjectBody`): a body
     *    that is stored or packaged already, written by an install, a package
     *    copy, a migration pass or the default-visibility write. Read by the
     *    unique rule check (`uniqueOverDuplicatesFindings`), which is for an
     *    author's own save: an install is not asked, whoever wrote the file,
     *    and names the rules it leaves off (`uniqueRulesNotInForce`).
     *
     * Every other judge still runs. ⛔ Never derived from `force`. Set by
     * server code only; no HTTP, SDK or MCP door forwards it.
     */
    carriesDefinitionOver?: true,
    /**
     * [#35143, #38595] The names of the flows the same package copy plans to
     * write, under the names it writes them as: the copy door's plan. Both
     * copy doors state it on each flow write: `importUnmanagedPackage`, whose
     * items are the request's body, and `duplicatePackage`, whose items are
     * stored rows renamed into the target namespace (a copied step calls the
     * COPY's flow, which no stored row holds until the loop writes it). A
     * `flow` write's `subflow` / `map` call naming one of them is resolved by
     * the publish gate, as it resolves a flow of a `publishPackageDrafts`
     * batch (`pending.flows`). The plan holds once the loop ends: the import
     * is all-or-nothing, and on the best-effort duplicate a copied caller
     * whose planned callee was not written is withdrawn with it, into
     * `failed[]`.
     * Additive only: a name can let a call through, never refuse one. Set by
     * server code only; no HTTP door forwards it.
     */
    copyPlanFlowNames?: readonly string[],
    /**
     * [#46730] The objects a field of this item may point at beside the ones the
     * deployment holds, stated by a door that writes several items one at a
     * time: every object the same step writes, so two that point at each other
     * pass in either order, and, where the body is a stored one the door
     * carries to another address (`carried-field-targets.ts`), the objects its
     * fields already point at, whether they still exist or not. Read on an
     * `object` and an `object_extension` write only, by the publish gate
     * (`pending.objectNames`).
     * Additive only: a name can let a field through, never refuse one. Set by
     * server code only; no HTTP door forwards it.
     */
    plannedObjectNames?: readonly string[],
    /**
     * [#48282] The datasets the same step writes, whole and under the names it
     * writes them as, stated by a door that writes several items one at a time:
     * an item written before them may chart one. Read by the publish gate on
     * `object` and `view` writes (`planned-datasets.ts`, `pending.datasets`). One of a stored dataset's name stands in its place,
     * as it will once the step ends. [#48246] Their names are read on every
     * write that binds a dataset: one of them resolves as it will once the step
     * ends. Set by server code only; no HTTP door forwards it.
     */
    plannedDatasets?: readonly unknown[],
    /**
     * [#48246] The datasets a stored body already binds (`boundDatasetNames`),
     * stated by the doors that carry it to another address, the package copy
     * and the move into a package: none is judged again.
     * Additive only: a name can let a binding through, never refuse one. Set by
     * server code only; no HTTP door forwards it.
     */
    carriedDatasetNames?: readonly string[],
    /**
     * [#32656] The locales the findings' user sentences are composed in, in
     * ladder order: the request's locale, then the workspace default
     * (`SaveMetaItemRequestSchema.userTextLocales`). Stated by the door.
     */
    userTextLocales?: readonly (string | undefined)[],
    /**
     * [#39998] The create intent (`SaveMetaItemRequestSchema.createOnly`):
     * `true` refuses the save `409 METADATA_CONFLICT` when the name already
     * has a row, active or draft, in the package the save writes into.
     * Absent or `false`, the save is unchanged. The check is
     * `createOnlyTaken` and the refusal it builds is `createOnlyConflict`
     * (`protocol-save-conflict.ts`).
     */
    createOnly?: boolean,
    /**
     * The change note the write's history event records
     * (`SaveMetaItemRequestSchema.message`, `sys_metadata_history.change_note`),
     * as a publish records its own. The Setup adjustment doors state it on
     * their one active write. Absent, the event records none. No gate reads it.
     */
    message?: string,
};

/** The request of {@link ObjectStackProtocolImplementation.publishMetaItem}. */
type PublishMetaItemRequest = {
    type: string;
    name: string;
    actor?: string;
    message?: string;
    /**
     * [commit 490879ad0] ADR-0048 — the software package the draft being promoted was
     * listed under, when the caller has one to state. Forwarded whole to
     * {@link promoteDraftForPublish}, which threads it into BOTH the #9612
     * gate closure and `repo.promoteDraft`, so the gate and the write
     * resolve the draft under the SAME key it was listed by.
     *
     * Declared because it is REAL on this door, not merely tolerated:
     * since commit 9e04c3e35 `POST /meta/:type/:name/publish?package=PKG_ID` states it
     * on every HTTP-driven promotion that names a package — which is
     * Studio's designer save-then-publish loop. Until it was declared the
     * value flowed correctly but was invisible to every typed caller, and
     * the only caller that states one reaches this method through a cast,
     * so the binding was enforced by nothing. Commit 490879ad0 added the pins in
     * `protocol-publish-drafts-package-scope.test.ts`.
     *
     * ⚠️ `null` is NOT the same as absent, and the difference is load
     * bearing the whole way down: {@link promoteDraftForPublish} branches on
     * the KEY BEING PRESENT (`'packageId' in request`), so an ABSENT key
     * names no package while `null` pins the lookup to the UNBOUND row.
     * [#23495] Naming no package is no longer "match any package": the
     * publish promotes the draft a draft save naming no package writes
     * ({@link packagelessDraftAddress}), and is refused `409
     * RESOURCE_CONFLICT` when the item's active rows are bound to two or
     * more packages, except where the read naming no package serves the
     * row-held base ({@link packagelessRowHeldBaseAddress}): there it
     * promotes the base's draft into the base's row, as naming the base
     * does. [#42531] A publish with the key absent is refused 409 too,
     * while a draft is stored, for a name an enabled package ships beside
     * another package's own item of it
     * ({@link besideOwnItemHoldersRefusal}). Spread it in conditionally; never write
     * `packageId: maybeUndefined`, which arrives as a present-and-undefined
     * key, coerces to `null` downstream, and makes a package-bound draft
     * unfindable — a silent `no_draft` on the untouched path.
     */
    packageId?: string | null;
    // [commit 490879ad0] `environmentId` is deliberately NOT declared here, although
    // the REST door spreads it into this very request literal. It is the
    // multi-kernel ROUTING key, and it is out of the protocol request shape
    // by explicit maintainer ruling (recorded 2026-08-18, landed as commit 2a29caa53):
    // `resolveProtocol(environmentId)` has already selected the target
    // kernel before this method is entered, and this class reads its
    // environment off the INSTANCE (`this.environmentId`, set at
    // construction) and never off a request — measured, `request.environmentId`
    // occurs nowhere in this file. `packages/rest` declares that one
    // transport-level member on top of the declared shape instead
    // (`TransportScopedMetaRequest`), which is where a routing key belongs.
    // Adding it here would reverse that ruling rather than record it.
    /**
     * INTERNAL — `publishPackageDrafts` publishes many drafts and batch-applies
     * every seed body in ONE loader pass afterwards (cross-seed references need
     * multi-pass over the whole set), so it suppresses the per-item apply here.
     */
    _skipSeedApply?: boolean;
    /** [#22877] The bundle member whose draft to publish — {@link resolveBundleMemberSelector}; omitted, the canonical one. */
    member?: string;
    /** [#32656] The locales the findings' user sentences are composed in (`PublishMetaItemRequestSchema.userTextLocales`). */
    userTextLocales?: readonly (string | undefined)[];
    /**
     * [#36601] The caller's pin on the active row this promotion replaces
     * (`PublishMetaItemRequestSchema.parentVersion`): a token, `null` for "no
     * active row here", absent for unpinned.
     */
    parentVersion?: string | null;
    /**
     * [#36350] The caller's pin on the draft this promotion reads
     * (`PublishMetaItemRequestSchema.draftVersion`): a token, absent for
     * unpinned. Declared here, not only on the promotion's own parameter, so a
     * typed in-process caller can state it and an edit that picks members
     * instead of spreading the request cannot drop it unseen.
     */
    draftVersion?: string;
};

/** The request of {@link ObjectStackProtocolImplementation.rollbackMetaItem}. */
type RollbackMetaItemRequest = {
    type: string;
    name: string;
    toVersion: number;
    actor?: string;
    message?: string;
    /**
     * [#22877] The bundle member to revert — {@link resolveBundleMemberSelector};
     * omitted, the canonical one. The bundle shares one lineage counter, so
     * a version of ANOTHER member answers 404 `VERSION_NOT_FOUND`.
     */
    member?: string;
    /**
     * [ADR-0150 D3/D4, #32905] The package whose row this rollback restores,
     * as the `/layers` read names its package (`?package=` on the REST door).
     * Read for a type the history doors address by package only
     * (`PACKAGE_ADDRESSED_HISTORY_META_TYPES`; refused `400` on any other
     * type): its own row, its `.custom` pair's declared override,
     * or the package-less row its read falls back to; the version must be
     * that holder's — one attributed to no package, or to the environment,
     * only while it is the name's sole slot. Absent, a name two row slots
     * hold is refused `409` naming every holder, before anything is written,
     * except where the read naming no package serves the row-held base
     * ({@link packagelessRowHeldBaseAddress}): there the base's slot is
     * restored, as naming the base restores it. For a type stored per
     * `(package, name)`, a name the bare plain read refuses is refused `409`
     * the same way. [#42948] So is a name an enabled
     * package ships beside another package's own stored item of it
     * ({@link refuseRollbackBesideOwnItemHolders}). A name one holder holds, named
     * bare, restores a version of that holder's slot (its own, the
     * environment's, or one attributed to no package); a version recorded as
     * another package's (a holder whose row was deleted) answers `404
     * VERSION_NOT_FOUND` naming that package, with nothing written.
     */
    packageId?: string;
};

/** The request of {@link ObjectStackProtocolImplementation.deleteMetaItem}. */
type DeleteMetaItemRequest = {
    type: string;
    name: string;
    parentVersion?: string | null;
    actor?: string;
    /**
     * The change note the delete's history tombstone records
     * (`DeleteMetaItemRequestSchema.message`, `sys_metadata_history.change_note`).
     * Absent, the tombstone records none. No gate reads it.
     */
    message?: string;
    state?: 'active' | 'draft';
    /**
     * When true, also drop the object's physical table after the metadata
     * is removed (object + active only; never `sys_`). Default false keeps
     * delete non-destructive to data. Used by the "discard a previewed
     * object" flow so a publish-to-preview leaves no orphan table.
     * [#23415] Only with the object's last stored row: while another row
     * of it stays stored, the delete is refused `409 RESOURCE_CONFLICT`
     * ({@link dropStorageRemainingRowsRefusal}).
     */
    dropStorage?: boolean;
    /** [#48252] The locales `advisories[].userMessage` is composed in; an uninstall states its own. Absent: `en`. */
    userTextLocales?: readonly (string | undefined)[];
    /** [#22877] The bundle member to reset — {@link resolveBundleMemberSelector}; omitted, the canonical one. */
    member?: string;
    /**
     * [#23165, ADR-0048] The package whose row this delete removes, as a
     * save names the row it writes (`?package=` on the REST door). Named,
     * the delete removes that package's row and never another package's;
     * [#42323] where that package ships the item, stores no row of it and the
     * read naming it serves the environment's package-unbound row, it removes
     * that row ({@link environmentRowServedAt}). Absent or `null`
     * names no package: the delete removes the row of the one package the
     * item's rows at its state are bound to, is refused `409
     * RESOURCE_CONFLICT` when they are bound to two or more (except where the
     * read naming no package serves the row-held base,
     * {@link packagelessRowHeldBaseAddress}: there it removes the base's row,
     * as naming the base does), and with none removes the package-unbound
     * row ({@link packagelessAddress}). [#42323] Beside a disabled package's
     * row, while an enabled package ships the item, it removes the
     * package-unbound row, not the disabled package's ({@link bareRemovalTakesEnvironmentRow}).
     * [#43341] A disabled package's active row is otherwise never removed so:
     * refused `409 RESOURCE_CONFLICT`, the remedy the enable.
     * [#23495] A draft discard naming none removes the draft a draft save
     * naming none writes ({@link packagelessDraftAddress}), the one the
     * per-item publish naming none promotes; [#42323] beside a disabled
     * package's row or draft, while an enabled package ships the item, it
     * removes the package-unbound draft where one is stored.
     */
    packageId?: string | null;
    /**
     * Server-stated: why the holders of the name are not judged
     * (`protocol-held-name.ts`). `move-in`: the same step puts the same
     * definition back in its package. `uninstall`: the package goes, and an
     * app's uninstall is not judged. No request body reaches it.
     */
    heldNameExemption?: 'move-in' | 'uninstall';
};

// Shared with `protocol.ts` and the sibling preamble modules; module-private before the move.
export type { DeleteMetaItemRequest, PublishMetaItemRequest, RollbackMetaItemRequest, SaveMetaItemRequest };
