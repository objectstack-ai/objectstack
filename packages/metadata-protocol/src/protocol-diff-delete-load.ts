// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29985 codemod] The "Diff, deleteMetaItem, loadMetaFromDb, load reports,
 * findReferencesToMeta" facet of `ObjectStackProtocolImplementation`: the
 * bodies of `diffMetaItem`, `deleteMetaItem`, `deleteMetaItemUnaudited`,
 * `loadMetaFromDb`, `findReferencesToMeta` moved out of `protocol.ts` whole (split
 * by #29998).
 *
 * A MOVE, not a redesign. `ProtocolDiffDeleteLoadFacet` is a stateless facet over the host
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

import { touchedByDelete } from './action-lock-object.js';
import { servedFromStoredBatch, storedObjectRowsBatch } from './stored-object-rows-batch.js';
import { serveStoredItemConversion } from './protocol-stored-item-conversion.js';
import { mayNameRetiredField, retiredFieldBootLine, storedRetiredFieldReferences } from './stored-retired-fields.js';
import { applyOldShapeFormRowRemovals, healOldShapeFormRowRemovals, type OldShapeFormRowRemoval } from './protocol-form-writes.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import {
    historyRowsOfMember,
    holdsEnvironmentOwnAction,
    isVersionOf,
    packagelessAddressAmbiguityRefusal,
    versionNotFoundError,
    versionOfAnotherSlotError,
} from './sys-metadata-repository.js';
import { historySlotOf, refusePackageSelectorOutsideSlottedTypes } from './protocol-history-slots.js';
import {
    ConflictError,
    findUndeclarableFieldType,
    isObjectFieldTypeRefused,
    readLegacyOrganizationRows,
    storedMetadataTypesWithheldFrom,
} from '@objectstack/metadata-core';
import { isMissingTableError } from '@objectstack/metadata/errors';
import { pluralToSingular } from '@objectstack/spec/shared';
import { isServedOverrideRowOf } from './served-override.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { isOwnPackageItem, isOwnPackageItemRow } from './protocol-own-package-item.js';
import { someShipperOf } from './protocol-environment-rows.js';
import type { ServedOverrideRow } from './served-override.js';
import { CONNECTOR_REFERENCE_SITES, REFERENCE_SITES } from './reference-sites.js';
import { computeMetadataDiagnostics } from './metadata-diagnostics.js';
import { hasMetadataRedactor, redactMetadataItem } from './metadata-redaction.js';
import { isPairRowRemoval } from './protocol-packaged-base-refusal.js';
import { canonicalMetaType, canonicalizeMetaRequestType } from './protocol-meta-type-schema.js';
import { boundPackageOf, servesSealedOverrideRow } from './protocol-package-bindings.js';
import { OBJECT_EXTENSION_TYPE, serveUnreadableStoredObjectExtension, storedKernelObjectExtensionLine, storedObjectExtensionInvalidLine, storedObjectExtensionNotRegisteredLine, storedObjectExtensionRefusals, unreadableStoredObjectExtensionReason, type ObjectExtensionRegistry, type StoredObjectExtensionRefusal } from './protocol-object-extension-item.js';
import { accessKeyServingPhrase } from './protocol-stored-access-key.js';
import { POSITION_EXTENSION_TYPE, serveUnreadableStoredPositionExtension, unreadableStoredPositionExtensionReason, type PositionExtensionRegistry } from './protocol-position-extension-item.js';
import { PERMISSION_EXTENSION_TYPE, serveUnreadableStoredPermissionExtension, unreadablePermissionExtensionNames, unreadableStoredPermissionExtensionReason, type PermissionExtensionRegistry } from './protocol-permission-extension-item.js';
import { isPairAdjustmentType } from './unreadable-pair-row-body.js';
import { remainingRowsPhrase } from './protocol-authoring-refusals.js';
import { memberOption, mutationEventMember, resolveBundleMemberSelector } from './protocol-bundle-members.js';
import { mutationEventPackage, projectorEventPackage } from './protocol-mutation-package.js';
import {
    carryCatalogedErrorCode,
    carryDeclaredUserMessage,
    overlayDeleteFailureMessage,
} from './protocol-client-failures.js';
import { collectCompositeKeyHeadHits, collectConnectorReferenceHits, collectReferenceHits } from './protocol-reference-hits.js';
import { diffShallow } from './protocol-write-face.js';
import type { MutationProjectionOutcome } from './protocol-mutation-events.js';
import type { DeleteMetaItemRequest } from './protocol-door-requests.js';
import type { DroppedObjectStorage } from './protocol-storage-left-notice.js';
import { withRefusalAudit } from './protocol-refusal-audit.js';
import { captureStoredExpressionChange, fillStoredExpressionChange } from './protocol-stored-expression-fill.js';
import type { RuntimeAuthoringIssue } from './runtime-authoring-gate.js';
import type { ProtocolHost } from './protocol-host.js';
import { disabledDraftAddressRefusal, packagelessHolderRefusal, packagelessRowHeldBaseAddress } from './protocol-save.js';
import { countedRowHolders, shippedByCountedPackage } from './protocol-enabled-holders.js';
import { hiddenHolderOf, holderPhrase, withoutHiddenRows, type HiddenHolderOf } from './protocol-hidden-rows.js';
import { disabledPackageRowRemovalRefusal } from './protocol-disabled-package-row-removal.js';
import { hiddenWithDisabledHoldersRefusal } from './protocol-disabled-holders-hidden-write.js';
import { bareRemovalTakesEnvironmentRow, closedEnvironmentRowRemedy, environmentRowServedAt, isEnvironmentRowRemoval, isOwnRowRemoval, olderCustomizationShownAgain, removeEnvironmentRowServedAt } from './protocol-environment-row-removal.js';
import { ownItemHoldersRefusal } from './protocol-meta-item-face.js';
import { PACKAGE_SLOTTED_STORE_TYPES, historyRowAttribution, isPlatformRecordRow } from '@objectstack/metadata';
import { packagesStoringRowBeside, sealedOverlayRowOf } from './protocol-sealed-overlay-report.js';
import { storedSpecInvalidRemedy } from './protocol-stored-spec-invalid-remedy.js';
import { deleteTakesRepositoryPath, runsPackagedBaseRemovalDoor } from './protocol-packageless-removal-verdict.js';
import { retireOverlayCacheOnRollback } from './meta-overlay-cache.js';
import { isObjectDefaultVisibilityWrite, objectDefaultVisibilityAppDefault, objectDefaultVisibilityChange, objectDefaultVisibilityChangeRefusal } from './protocol-object-default-visibility-judge.js';
import { isPermissionSetAdjustmentWrite, permissionSetAdjustmentChanges, permissionSetAdjustmentDoorRefusalError } from './protocol-permission-set-adjustment-judge.js';
import { heldNameDeleteVerdict } from './protocol-held-name.js';
import { isPositionAdjustmentWrite, positionAdjustmentChanges, positionAdjustmentDoorRefusalError } from './protocol-position-adjustment-judge.js';

/**
 * [#33308] The row slot a `sys_metadata` row is: its bound package, or `null`
 * for the package-less row — the binding {@link historySlotOf} reads off the
 * row a read naming a package serves.
 */
function rowSlotOf(row: { package_id?: unknown }): string | null {
    return typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : null;
}

/**
 * [#46404, ADR-0150 D3] The row of a code-only type a delete on the legacy
 * raw-engine path removes, of every stored row of the name (`rows`, in the
 * order the store answers them). FROM (`main` 7644abf8): the first one,
 * whatever its package and state.
 *
 *  - Naming a package: that package's row, and no other.
 *  - Naming none: never a disabled package's ({@link hiddenHolderOf}). Of
 *    several others, the first one, as before.
 *  - A draft discard removes a draft. A delete removes the published row, and
 *    a draft where no published row is addressed, as before.
 */
function codeOnlyRowToRemove<R extends { package_id?: unknown; state?: unknown }>(
    engine: unknown,
    request: { type: string; name: string; packageId?: string | null; state?: string },
    rows: readonly R[],
): R | undefined {
    const hidden = request.packageId == null
        ? hiddenHolderOf(engine, request.type, request.name, rows.map(rowSlotOf))
        : undefined;
    const addressed = rows.filter((row) => {
        const slot = rowSlotOf(row);
        return request.packageId != null ? slot === request.packageId : slot === null || hidden?.(slot) === undefined;
    });
    const draft = addressed.find((row) => row.state === 'draft');
    return request.state === 'draft' ? draft : addressed.find((row) => row.state !== 'draft') ?? draft;
}

/**
 * [#32692, ADR-0150 D4] Whether the boot hydration registers the stored row
 * `(type, name)` bound to `packageId` into that package's own overlay slot,
 * where the reads naming the package serve it: the row is bound to a package
 * the registry counts among the name's enabled holders, on a type whose rows
 * take their package's slot (the per-`(package, name)` store types, never a
 * `flow`, whose name keeps one bare slot). Such a row is served, so the
 * sealed-overlay census does not name it.
 */
function servedInOwnPackageSlot(host: Pick<ProtocolHost, 'engine'>, type: string, name: string, packageId: unknown): boolean {
    const bound = boundPackageOf(packageId);
    if (bound === undefined) return false;
    const canonical = canonicalMetaType(type);
    if (canonical === 'flow' || !PACKAGE_SLOTTED_STORE_TYPES.has(canonical)) return false;
    const registry = (host.engine as { registry?: { packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null): readonly string[] | undefined } } | undefined)?.registry;
    if (typeof registry?.packageScopedHoldersOf !== 'function') return false;
    return (registry.packageScopedHoldersOf(canonical, name, bound) ?? []).includes(bound);
}

export class ProtocolDiffDeleteLoadFacet {
    /** The body of `ObjectStackProtocolImplementation#diffMetaItem`; the method's docblock there is its contract. */
    static async diffMetaItem(host: Pick<ProtocolHost, 'declinesStoredRow' | 'diffMetaItem' | 'engine' | 'findEnvironmentRow' | 'findEnvironmentRows' | 'findServedOverlayRow' | 'packagelessAddress' | 'packagelessReadAddress' | 'readItemActiveRows' | 'resolveRowlessExpandedView' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf'>, request: {
            type: string;
            name: string;
            fromVersion?: number;
            toVersion?: number;
            /** [ADR-0150 D3/D4, #33308] The package whose versions to compare — {@link historySlotOf}; omitted, the name's. */
            packageId?: string;
        }): Promise<{
            type: string;
            name: string;
            fromVersion: number | null;
            toVersion: number | null;
            added: Array<{ path: string; value: unknown }>;
            removed: Array<{ path: string; value: unknown }>;
            changed: Array<{ path: string; from: unknown; to: unknown }>;
        }> {
        // [#8868] #4432 / #7894 — CANONICAL TYPE KEY. See {@link canonicalMetaType}.
        // `diffMetaItem` is the NINTH `/meta` entry point on this URL family
        // (`GET /api/v1/meta/:type/:name/diff`, caller-supplied `:type`, registered
        // at `rest-route-ledger.ts:184`) and was the last one still deriving its type
        // key from `PLURAL_TO_SINGULAR` — the MANIFEST-COLLECTION map #7894 moved this
        // boundary off. The same one-line replacement #8769 (`publishMetaItem`) and
        // #8819 (`rollbackMetaItem`) made, for the same reason.
        //
        // What the fold reaches here, measured rather than assumed:
        //
        //  • the history read below, which queries `sys_metadata_history` by `type`.
        //    For the four MANIFEST-ABSENT types (`field`, `seed`, `external_catalog`,
        //    `translation` — legitimately absent from the manifest map because they
        //    are not stack collections) a plural stayed plural all the way into that
        //    `where`, matched no row, and this function answered a well-formed EMPTY
        //    diff for an item that DOES have history. Not a refusal and not an error:
        //    a silent "nothing changed" on a routed live endpoint, which is why this
        //    is a wrong-answer defect rather than #8819's protection-bypass class.
        //    Manifest-PRESENT types (`views` → `view`) folded already and were never
        //    affected — that asymmetry is what makes `fields` the discriminating
        //    fixture in the pins and `views` a fold that proves nothing.
        //  • the #7894 boundary REFUSAL, which never ran on this verb at all: an
        //    unrecognised spelling of a declared type (`viewes`) was forwarded to the
        //    plugin path instead of refused `400 INVALID_REQUEST`.
        //  • the echoed `type` in the response below. Reassigning `request` is what
        //    makes that echo report the CANONICAL spelling, and that is the precedent
        //    this family already set rather than a new answer: `saveMetaItem` and
        //    `deleteMetaItem` both `return { type: request.type }` AFTER their fold,
        //    and #8819's own header calls reporting the CALLER's spelling for a row
        //    addressed under the canonical one the defect it was fixing. The echo now
        //    names the spelling the read actually used.
        request = canonicalizeMetaRequestType(request);
        // Canonical by construction from the fold above. NOT a second fold: the
        // `PLURAL_TO_SINGULAR` lookup that used to stand here is exactly what #7894
        // removed from this boundary. The binding survives under its own name because
        // the read below reads it as "the key the row is stored under" — the same
        // shape {@link rollbackMetaItem} keeps.
        const singularType = request.type;
        // [#33308] `?package=` addresses a holder of a type stored per
        // `(package, name)` only; on any other type it is refused first, as
        // the history and rollback doors refuse it, never accepted and dropped.
        refusePackageSelectorOutsideSlottedTypes(singularType, request.packageId);
        // [#21442] A view name with no stored row of its own that a stored
        // view container in this caller's scope expands — a name the by-name
        // read answers with the container's expansion — has no versions of its
        // own, and none are synthesized for it. The comparison is the
        // container's own row's, made exactly as this method makes it under the
        // container's own name, and the answer says so: its `name` is the
        // container's — the item actually diffed, the same rule the echoed
        // `type` follows above.
        const expandedFrom = await host.resolveRowlessExpandedView(
            { type: singularType, name: request.name },
        );
        if (expandedFrom !== undefined) {
            return host.diffMetaItem({ ...request, name: expandedFrom.container.name });
        }
        // [ADR-0150 D3/D4, #33308] The third door of the history family reads
        // the slot the history and rollback doors read ({@link historySlotOf}):
        // for a type stored per `(package, name)` the name's versions
        // interleave every holder's, so a name two holders hold is refused
        // `409` naming both when no package is named, before any version is
        // read, and `?package=` compares that holder's versions alone — its
        // own versions on both sides, its own active row as the default `to`
        // side, and the default `from` side found among its own versions.
        // ⛔ Never a version of another holder compared as this one's earlier
        // or later body. A name one slot holds, named bare, compares that
        // slot's versions: its own, the environment's and those attributed to
        // no package (the sole-holder rule), while a version recorded as a
        // holder whose row was deleted is refused saying whose, as the bare
        // rollback refuses it. [#46255] Two slots only because a disabled
        // package's row is counted: the one enabled holder's (`enabledHolder`).
        const slot = await historySlotOf(host, {
            type: singularType, name: request.name,
            ...(request.packageId !== undefined ? { packageId: request.packageId } : {}),
            enabledHolder: true,
        });
        const versionsOf = slot?.owner;
        // [#8798] Read the history rows DIRECTLY, once. `historyMetaItem`
        // cannot serve this function: its `MetadataEvent` shape doesn't carry
        // the per-(type,name) `version` a diff selects versions by, so its
        // result was computed into a `versions` array and then discarded
        // (`const _used = versions; void _used;`) while the real read happened
        // below — a second, unused round trip over `sys_metadata_history` on
        // every request to a routed, live endpoint.
        //
        // ⛔ Do not reinstate a `historyMetaItem` call here "for the
        // authorization check". It never performed one for this path, measured
        // both ways: its early return (`isOverlayAllowed` / `isRuntimeCreateAllowed`)
        // answers `{ events: [] }` WITHOUT throwing and without touching the
        // engine, so the five types that take it (`field`, `job`, `api`,
        // `capability`, `agent`) had their diff served by the read below
        // regardless — the gate never reached this function's output. What the
        // discarded call did change was failure behaviour, and only by accident:
        // being unguarded, it made a `sys_metadata_history` outage FATAL for
        // gated-open types while the `try` below answered an empty diff for the
        // five gated-shut ones. One outage, two answers, decided by type. The
        // `catch` below is this function's only stated intent for that failure,
        // so removing the call makes every type take it. Pinned in
        // `protocol.diff-dead-history-read.test.ts`.
        const histRows: Array<{ version: number; body: Record<string, unknown> | null }> = [];
        // [#33308] The rows of another slot, by version: named, they are
        // refused saying whose they are, never compared.
        const otherSlotRows = new Map<number, Record<string, unknown>>();
        try {
            // [#21908, ADR-0096 D5] The explicit system opt-in: the history
            // lineage is a platform store the diff door already authorized.
            // Principal-less,
            // the engine refuses it, and the `catch` below would have answered
            // an empty diff for an item that has history.
            // [#22877] The canonical member's lineage only — a by-name diff of a
            // bundled type compares the member a by-name read serves, never a
            // second locale's snapshot as its "earlier version".
            const rows: any[] = historyRowsOfMember<any>(singularType, await host.findEnvironmentRows('sys_metadata_history', {
                where: {
                    type: singularType,
                    name: request.name,
                },
                context: { isSystem: true },
            }));
            rows.sort((a: any, b: any) => (a.version ?? 0) - (b.version ?? 0));
            for (const r of rows) {
                if (versionsOf !== undefined && !isVersionOf(r, versionsOf)) {
                    otherSlotRows.set(r.version ?? 0, r);
                    continue;
                }
                const body = r.metadata == null
                    ? null
                    : (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata);
                histRows.push({ version: r.version ?? 0, body });
            }
        } catch (error) {
            // [#8833] ADR-0110 D3 — a miss and an outage are different facts, and a
            // consumer must never read one as the other.
            //
            // This `catch` used to be EMPTY and fall through, leaving `histRows` at
            // `[]`. The invention then happened below, where that never-filled
            // accumulator is read as though it were a real answer: a
            // `sys_metadata_history` outage was served as a well-formed 200 with
            // `added`/`removed`/`changed` all empty — byte-identical to "these two
            // versions are the same". An operator comparing versions before a
            // rollback, and any SDK or agent reading this endpoint, acted on
            // "unchanged" with full confidence, and no log line was emitted either.
            // (That fall-through shape is also why `check-durability-degradation-log-
            // level`'s read-seam-invention rule cannot see this seam despite scanning
            // this package: it keys on `ts.isReturnStatement` and this `catch`
            // returned nothing. Extending that gate is #8845 in the devx lane.)
            //
            // Maintainer ruling (2026-08-15, #8833 comment 5302933802): route the
            // failure through the platform's EXISTING discrimination rather than
            // adding a response field. The genuinely-absent-table case — a minimal
            // deployment that never provisioned history — keeps its benign empty
            // answer, because there really are no rows and a first boot must not
            // explode. EVERY other read failure (connection drop, timeout, permission
            // denial, query error) propagates the 503.
            // {@link rethrowUnlessMetadataStoreUnprovisioned} is that single
            // discriminator — the same guard #5532 restored for `getMetaItems` and
            // #8855 carries for `getMetaDiagnostics` — and it is conservative in the
            // safe direction: an UNRECOGNISED error is loud, never benign.
            //
            // ⚠️ This ADDS loudness where there is now none, uniformly for every
            // type. Before PR #8841 the outage threw for gated-open types (`view`)
            // and was swallowed for gated-shut ones (`field`, `job`, `api`,
            // `capability`, `agent`); #8841 deleted the discarded `historyMetaItem`
            // round trip that caused that split, so it had become silent everywhere.
            // The ruling was made against that post-#8841 state.
            //
            // ⛔ A `historyUnavailable: true` response key (the card's option B) was
            // DECLINED in the same ruling — a new published key with no consumer, on
            // the manual floor. Do not reintroduce it as "more informative".
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata_history');
        }
        const byVersion = new Map<number, Record<string, unknown> | null>();
        for (const r of histRows) byVersion.set(r.version, r.body);
        // [#26462] A named version with no row of this item is a miss;
        // [#33308] one another holder's slot owns is refused saying whose it
        // is (the rollback door's sentence), and nothing is compared.
        const namedVersionMiss = (version: number): Error => {
            const other = otherSlotRows.get(version);
            return other !== undefined && versionsOf !== undefined
                ? versionOfAnotherSlotError(
                    { type: singularType, name: request.name }, version, versionsOf, other, 'Nothing was compared.',
                    // [ADR-0150 D3] To a diff that named no package, no disabled one is named.
                    request.packageId === undefined
                        ? hiddenHolderOf(host.engine, singularType, request.name, [versionsOf.packageId, historyRowAttribution(other)]) : undefined,
                )
                : versionNotFoundError({ type: singularType, name: request.name }, version);
        };

        let fromBody: Record<string, unknown> | null = null;
        let toBody: Record<string, unknown> | null = null;
        let fromVersion: number | null = null;
        let toVersion: number | null = null;

        if (request.toVersion !== undefined) {
            toVersion = request.toVersion;
            // [#26462] ADR-0110 D3 — a named version with no row is a MISS,
            // never an empty side: compared as `{}` it answered "no change"
            // (both missing, or an item with no history at all) or
            // "everything removed" with a 200. Refused as the rollback door
            // refuses the same number. The read is keyed by (type, name), so
            // another item's version is this item's miss too. A delete
            // tombstone HAS a row (a `null` body, not `undefined`) and stays
            // served.
            const named = byVersion.get(request.toVersion);
            if (named === undefined) {
                throw namedVersionMiss(request.toVersion);
            }
            toBody = named;
        } else {
            // [#20397] The default `to` side is the CURRENT ACTIVE ROW, and ONE
            // read of that row supplies both of its facts: the body compared and
            // the `version` it is labelled with. `SysMetadataRepository.put`
            // stamps that column in the same transaction that appends the history
            // row carrying the same body, so it names the version this body is.
            //
            // The label used to come from the NEWEST `sys_metadata_history` row
            // instead, which is a draft save whenever a draft is pending (every
            // draft save appends a row too). Body and label then named different
            // rows: on the real REST stack an app answered `2 → 3` over its
            // version-1 body, and a view answered "no changes" labelled `1 → 2`
            // while version 2 differs.
            //
            // Read here, not through `SysMetadataRepository.get`: its
            // `MetadataItem` projection carries the row's content hash but not
            // its lineage `version`. Same predicate as that read (active state, no
            // package scope), and VERBATIM like the history bodies it is compared
            // against: no ADR-0087 conversion on either side.
            //
            // No active row (a draft-only item, a deleted one) ⇒ that side is
            // absent and so is its label: `null`, as `DiffMetaItemResponseSchema`
            // declares, never the number of a row whose body is not the one
            // compared. ⛔ Do not recover a number by matching bodies or hashes
            // against history: a publish and a revert both write rows whose
            // bodies repeat earlier ones.
            // [#21908, ADR-0096 D5] The explicit system opt-in, as the history
            // read above.
            const currentWhere = {
                type: singularType, name: request.name, state: 'active',
                // [#22877] The canonical member, as the by-name read serves.
                ...overlayMemberWhere(singularType),
            };
            // [#33308] Addressed, the to side is the addressed slot's own
            // active row (bound to its package, or the package-less row for
            // the environment's slot), never another holder's row of the
            // name; a slot no row holds has no active side.
            const current = (versionsOf !== undefined
                ? ((await host.findEnvironmentRows('sys_metadata', { where: currentWhere, context: { isSystem: true } }))
                    .find((row: { package_id?: unknown }) => rowSlotOf(row) === versionsOf.packageId) ?? null)
                : await host.findEnvironmentRow('sys_metadata', {
                    where: currentWhere,
                    context: { isSystem: true },
                })) as { metadata?: unknown; version?: unknown } | null;
            toBody = current?.metadata == null
                ? null
                : (typeof current.metadata === 'string'
                    ? JSON.parse(current.metadata)
                    : current.metadata as Record<string, unknown>);
            toVersion = current && typeof current.version === 'number' ? current.version : null;
        }
        if (request.fromVersion !== undefined) {
            fromVersion = request.fromVersion;
            // [#26462] The same miss on the from side — see the to side above.
            const named = byVersion.get(request.fromVersion);
            if (named === undefined) {
                throw namedVersionMiss(request.fromVersion);
            }
            fromBody = named;
        } else if (toVersion !== null) {
            // [#20451] The default from side is the NEAREST EARLIER history row
            // whose body DIFFERS from the to side's, not the row immediately
            // before it. Every draft save appends a history row and a publish
            // appends the promoted body again as the next one, so the row
            // immediately before a published version is usually the draft save
            // it came from, with the same body: the default answered "no
            // changes" right after every publish, and the change the publish
            // carried was one explicit range away.
            //
            // "Differs" is this diff's OWN equality — `diffShallow`'s three
            // buckets not all empty, with an absent body compared as `{}`
            // exactly as the comparison below compares it — never a second
            // notion of which rows count. So a body-less row (a delete's
            // tombstone) differs from any non-empty to side and the walk stops
            // on it, naming the deletion: the item did not exist there.
            // ⛔ Do not branch on `operation_type` or add a lifecycle column to
            // tell drafts from publishes: the #20378 ruling (comment
            // 5865708652) declined the state column, and the retriage answer
            // on #20451 (comment 5875579209) is this equality over every row.
            //
            // The walk reads only `histRows`, already the item's whole history
            // from the one `find` above, sorted by version; it adds no read and
            // no cap. No earlier row differs ⇒ the from side is absent (`null`,
            // everything added), the answer for an item with no earlier version.
            const earlier = histRows.map((r) => r.version).filter((v) => v < toVersion!);
            const rawTarget = toBody ?? {};
            for (let i = earlier.length - 1; i >= 0; i--) {
                const candidate = byVersion.get(earlier[i]!) ?? null;
                const d = diffShallow(candidate ?? {}, rawTarget);
                if (d.added.length || d.removed.length || d.changed.length) {
                    fromVersion = earlier[i]!;
                    fromBody = candidate;
                    break;
                }
            }
        }
        // [commit 75e66fc8e] Diff RAW, then redact the EMITTED values — maintainer ruling
        // (recorded in that commit's message), Option B. The comparison runs on the stored
        // bodies untouched, so a credential ROTATION still registers as a
        // changed path; only the values leaving this function are taken from
        // the type's redacted projection of those same bodies.
        //
        // ⛔ Redacting the bodies BEFORE `diffShallow` (Option A) was ruled out
        // and must not be reintroduced as a simplification: two redacted bodies
        // are equal at a redacted path, so the rotation would vanish into a
        // no-diff — destroying the one fact this endpoint exists to serve.
        //
        // WHY SUBSTITUTION RATHER THAN PATH-MATCHING against `redactedKeys`:
        // the two namings live on different planes. `diffShallow` is TOP-LEVEL
        // (a nested change collapses to one entry at the top-level key, whose
        // value is the whole sub-object), while `redactedKeys` is nested and
        // dotted (`config.password`). So `redactedKeys.includes(entry.path)`
        // would match NOTHING on the real leak — the leaking entry's path is
        // `config`. Reading each emitted value out of the already-redacted body
        // gets the nested case right for free and mints no second rule set:
        // the redactor stays the single source of what a credential is.
        const rawFrom = fromBody ?? {};
        const rawTo = toBody ?? {};
        const diff = diffShallow(rawFrom, rawTo);
        let served = diff;
        // Skipped entirely for the overwhelming majority of types, which register
        // no redactor — `hasMetadataRedactor` is the seam that answers that
        // without this call site having to know which types hold a secret.
        if (hasMetadataRedactor(singularType)) {
            const servedFrom = redactMetadataItem(singularType, rawFrom) as Record<string, unknown>;
            const servedTo = redactMetadataItem(singularType, rawTo) as Record<string, unknown>;
            // Both sides, and all three buckets: leaking either the old or the
            // new value defeats the point (the ruling's second binding note).
            served = {
                added: diff.added.map((e) => ({ path: e.path, value: servedTo[e.path] })),
                removed: diff.removed.map((e) => ({ path: e.path, value: servedFrom[e.path] })),
                changed: diff.changed.map((e) => ({ path: e.path, from: servedFrom[e.path], to: servedTo[e.path] })),
            };
        }
        return {
            type: request.type,
            name: request.name,
            fromVersion,
            toVersion,
            ...served,
        };
    }

    /** The body of `ObjectStackProtocolImplementation#deleteMetaItem`; the method's docblock there is its contract. */
    static async deleteMetaItem(host: Pick<ProtocolHost, 'deleteMetaItemUnaudited' | 'recordMetadataAudit'>, request: DeleteMetaItemRequest): Promise<{
            success: boolean;
            message?: string;
            reset?: boolean;
            seq?: number;
            /** [ADR-0094] Outcome of the awaited mutation projector, when one is registered. */
            projectionApplied?: MutationProjectionOutcome;
            /** [#32958] The stored-expression fill of the object the removal changed, [#48252] and a table `dropStorage` left; omitted when nothing to report. */
            advisories?: RuntimeAuthoringIssue[];
        }> {
        // [#28355] A refusal that carries no row of its own leaves its `denied` row here.
        return withRefusalAudit((entry) => host.recordMetadataAudit(entry), {
            operation: 'delete', type: request.type, name: request.name, packageId: request.packageId, actor: request.actor,
            source: 'protocol.deleteMetaItem',
        }, () => host.deleteMetaItemUnaudited(request));
    }

    /** [#28355] The body of {@link deleteMetaItem} before its refusal audit; that method's docblock is the contract. */
    static async deleteMetaItemUnaudited(host: Pick<ProtocolHost, 'authoringChannel' | 'assertLockAllowsDelete' | 'declinesStoredRow' | 'deleteMetaItemUnaudited' | 'dropObjectStorage' | 'dropStorageRemainingRowsRefusal' | 'emitMetaItemPublished' | 'emitMetadataMutation' | 'engine' | 'environmentId' | 'findEnvironmentRow' | 'findEnvironmentRows' | 'getOverlayRepo' | 'getServicesRegistry' | 'isArtifactBacked' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'metadataConflictRefusal' | 'originGatedRemovalRefusal' | 'packagedArtifactOwner' | 'packagedBaseRefusal' | 'packagelessAddress' | 'packagelessDraftAddress' | 'packagelessOverlayWriteRefusal' | 'readItemActiveRows' | 'optimisticConflictAuditEntry' | 'readMetaItemFace' | 'recordMetadataAudit' | 'refuseOrganizationScopedWrite' | 'refusePackagedBaseRemoval' | 'registryAllowsOverlay' | 'restoreArtifactRegistryView' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'runMutationProjector' | 'shippedArtifactsOf' | 'shouldDropStorage' | 'storedParentForToken' | 'applyRegistryWriteThrough' | 'readActiveOverlayRows' | 'storedOverlayEntries' | 'expandStoredViewContainers'>, request: DeleteMetaItemRequest): Promise<{
            success: boolean;
            message?: string;
            reset?: boolean;
            seq?: number;
            /** [ADR-0094] Outcome of the awaited mutation projector, when one is registered. */
            projectionApplied?: MutationProjectionOutcome;
            /** [#32958] The stored-expression fill of the object the removal changed, [#48252] and a table `dropStorage` left; omitted when nothing to report. */
            advisories?: RuntimeAuthoringIssue[];
        }> {
        // [ADR-0168 D3.1] The Setup door's pass, read off the request as it entered.
        const visibilityPass = isObjectDefaultVisibilityWrite(request);
        // [ADR-0168 D3.3] …and the permission-set adjustment door's, the same way.
        const adjustmentPass = isPermissionSetAdjustmentWrite(request);
        // [ADR-0168 D3.2] …and the position adjustment door's, the same way.
        const positionAdjustmentPass = isPositionAdjustmentWrite(request);
        // [#42323] …and this door's own: the environment's row served at a
        // shipping package's address, and an uninstall's own rows.
        const environmentRowPass = isEnvironmentRowRemoval(request);
        const ownRowOnly = isOwnRowRemoval(request);
        // [ADR-0131 D6] FIRST: an organization-scoped delete is refused.
        // See {@link organizationScopedWriteRefusal}.
        host.refuseOrganizationScopedWrite(
            `Metadata item '${request.type}/${request.name}'`, request,
        );
        // #4432 — CANONICAL TYPE KEY. See {@link canonicalMetaType}. Without it
        // the authorization tier (`isOverlayAllowed` / `isArtifactBacked`) and
        // the registry heal (`restoreArtifactRegistryView`) read the caller's
        // spelling while the repository deletes under the singular — so a
        // DELETE could remove the row and leave the shadow it was meant to lift.
        request = canonicalizeMetaRequestType(request);
        // [#22877] Ruling 6116165299 (Q2 i): a reset by name removes ONE
        // member's row of a bundled type — the selector's, else the canonical
        // one — and heals the registry for that member alone.
        const member = resolveBundleMemberSelector(request.type, request.member);
        // [#21899] The removal verdict on an ORIGIN-GATED code-defined item
        // (ADR-0126 §3: `datasource` — code-defined read-only, runtime-created
        // free), held back until the row probe below. See
        // {@link originGatedRemovalRefusal}: the item itself is never removed
        // here, but a stored row under its name is, as repair.
        const originGatedRefusal = host.originGatedRemovalRefusal(request.type, request.name);
        // [#28412, ADR-0146 D9 item 1] A removal naming the shipping package's
        // pair, of a type whose declared override the gate admits ([#30062]
        // every open type, no longer `flow` alone): it removes the row the
        // override is stored in, and the code package's item is served (a
        // flow's armed) again. Admitted past the sealed-removal refusal and
        // told to the store as a runtime-only removal, as the declared save
        // is ({@link isPairRowRemoval}).
        // [ADR-0150 D4, #32552] Judged against every package that ships the
        // name ({@link someShipperOf}): two namespaces' items of one name each
        // carry their own pair, so the pair named here is judged against its
        // own base, never against whichever shipper registered first.
        const installed = installedManifestsOfEngine(host.engine);
        const pairRowRemoval = someShipperOf(host, request.type, request.name,
            (base) => isPairRowRemoval(request.type, base, request.packageId, installed));
        // Two-tier authorization for delete (mirrors saveMetaItem).
        //  • Artifact-backed item → delete becomes a tombstone overlay,
        //    requires `allowEnvironmentOverlay`…
        //  • …EXCEPT when the type's entry carries `supportsOverlay: true` —
        //    the removal carve-out: removing the row removes no managed
        //    definition (and changes what is served for `permission` alone),
        //    so it is repair and is allowed without it. The flag opens no save
        //    and decides no read. [#6960, delete-only; see below.]
        //  • DB-only item → hard delete of a user-created row,
        //    requires `allowRuntimeCreate` (or `allowEnvironmentOverlay`).
        // [#39652] See {@link runsPackagedBaseRemovalDoor}; the boot census asks it too.
        if (runsPackagedBaseRemovalDoor(host)) {
            const overlayAllowed = host.isOverlayAllowed(request.type);
            const runtimeCreateAllowed = host.isRuntimeCreateAllowed(request.type);
            const artifactBacked = host.isArtifactBacked(request.type, request.name);
            // [#6960] …and the ONE removal the refusal above must not swallow.
            //
            // MAINTAINER RULING, 2026-08-10 (#6960): removing a legacy env
            // overlay on a type whose per-org override channel was rolled back
            // is allowed through the ordinary delete path. Deleting an overlay
            // restores the code-declared state — it is the NARROWING direction
            // and cannot widen anything — so refusing it serves no security
            // purpose while trapping the repair behind `OS_METADATA_WRITABLE`.
            //
            // ⛔ DELETE ONLY, AND IT IS NOT AN OVERSIGHT. Create and update on
            // the same item stay refused exactly as before (`saveMetaItem`'s
            // sibling gate is untouched); a future tidy-up that "restores
            // symmetry" here re-opens the write door the rollback in commit ee58392e1 closed.
            // The asymmetry is the ruling.
            //
            // THE TIER BOUNDARY, which is what makes this narrow enough to be
            // safe: {@link mergesOverlayAtRead} is `supportsOverlay`, NOT
            // `allowEnvironmentOverlay`.
            //
            //  • `supportsOverlay: true` + `allowEnvironmentOverlay: false` — the
            //    ROLLED-BACK OVERLAYABLE tier (`permission` / `position` /
            //    `page` / `app` / `dataset` / `book`, and any type that lands
            //    in this shape later). Commit ee58392e1 closed the write door
            //    and, until ADR-0131 D6's seal, left the read path merging
            //    overlay-wins, so a row authored before the rollback shaped the
            //    effective body and the ordinary "Reset to package default" flow
            //    answered 403 with the item still customized. The seal now
            //    withholds such a row from the served read (`permission`
            //    excepted, {@link isUnservedSealedOverlay}); the row stays stored,
            //    and this branch is how the operator removes it.
            //  • `supportsOverlay: false` — `object` above all, whose overlay
            //    is a CONTRIBUTOR LAYER (ADR-0029 D9) rather than a merge, and
            //    whose reset refusal is D9.6's declared and maintainer-approved
            //    cost. This branch does not reach it and must not: pinned by
            //    `protocol-object-overlay-layer.test.ts` on both topologies.
            //
            // The same carve-out is mirrored — deliberately, not by accident —
            // in `SysMetadataRepository`'s delete gate, because that one is
            // TOPOLOGY-INDEPENDENT: a control-plane kernel skips this whole
            // block (`environmentId === undefined`) and would otherwise be
            // refused there instead, leaving the fix half-done. See
            // {@link SysMetadataRepository.assertDeleteAllowed}.
            //
            // [#20679] The verdict — the artifact-backed refusal AND the
            // carve-out above — was lifted, unchanged, into
            // {@link refusePackagedBaseRemoval}, so a second removal door onto
            // the same packaged artifact asks this one through
            // {@link packagedBaseRefusal} instead of carrying a copy.
            //
            // [#21899] An origin-gated code-defined item's verdict is that same
            // refusal, answered at the row probe instead of here: thrown when
            // no stored row exists, and lifted for the repair that deletes one.
            if (originGatedRefusal === null && !pairRowRemoval) host.refusePackagedBaseRemoval(request);
            if (!artifactBacked && !overlayAllowed && !runtimeCreateAllowed) {
                const err = new Error(
                    `Metadata type '${request.type}' does not allow runtime creation or deletion.`
                );
                (err as any).code = 'NOT_CREATABLE';
                (err as any).status = 403;
                throw err;
            }
        }

        // [ADR-0146 D11] The package-less removal of a packaged item's active
        // row, closed with the package-less write
        // ({@link packagelessOverlayWriteRefusal}): a delete naming no package,
        // of an item a code package ships, on one of the five overlay types,
        // whose row the ceremony would move (Setup's "Reset overlay"). Its
        // customization lives in the base's paired `.custom` once moved, and
        // `?package=<base>.custom` removes it there. On every topology, as
        // the save door's is, and ahead of the `_lock` gate's store read.
        //
        // ⛔ Not a draft discard: it changes nothing any read serves, and it is
        // how a package-less draft stored before the close is cleared (the
        // draft cannot be published package-less any more), including by the
        // discard-all walk, which names the package each draft is listed under.
        if (request.state !== 'draft') {
            const closed = await host.packagelessOverlayWriteRefusal({
                type: request.type,
                name: request.name,
                packageId: request.packageId,
                state: 'active',
                ...memberOption(member),
            }, 'delete');
            if (closed) throw closed;
        }

        // ADR-0010 L3 — lock blocks delete. [#21694] On EVERY topology, ranked
        // below the package removal door exactly as `saveMetaItem` ranks the
        // save gate below its package door (see the note there): on an
        // environment kernel that door has thrown above whenever it refuses;
        // on a host-config kernel a packaged base it refuses keeps the answer
        // that kernel already gave it — the repository's delete gate when an
        // overlay row exists, a no-op that leaves the artifact standing when
        // none does (see {@link packagedBaseRefusal}). [#21899] The
        // origin-gated repair is a removal the doors allow, so the `_lock`
        // gate asks about it as it asks about every other allowed removal.
        if (
            originGatedRefusal !== null
            || pairRowRemoval
            // [#34402] Asked at the delete's address, as the removal door
            // above is: a package's own item beside another namespace's
            // shipped item passes that door, so its `_lock` is judged here.
            || host.packagedBaseRefusal({ type: request.type, name: request.name, operation: 'delete', packageId: request.packageId }) === null
        ) {
            const lockErr = await host.assertLockAllowsDelete({
                type: request.type,
                name: request.name,
                // [#23297] The delete's address carries its package, as the save's does.
                ...(request.packageId ? { packageId: request.packageId } : {}),
                ...(request.actor ? { actor: request.actor } : {}),
                source: 'protocol.deleteMetaItem',
                touched: touchedByDelete(host, request),
            });
            if (lockErr) throw lockErr;
        }

        const singularTypeForRepo = pluralToSingular(request.type);
        // #5927 — the fact the four delete receipts below have to tell the
        // truth about, hoisted to method scope because it is read by BOTH
        // delete paths (repository and legacy raw-engine) and by `intent`.
        //
        // It is the SAME fact the repo path already computed inline for
        // `intent: 'override-artifact' | 'runtime-only'` — this binding
        // replaces that call rather than adding one, so the receipt split
        // costs zero new registry reads. (The two-tier authorization block
        // above computes it a second time under `request.type`; that one is
        // block-scoped to `environmentId !== undefined` and cannot be reused
        // here. Both spellings agree: `canonicalizeMetaRequestType` already
        // folded `request.type` to singular at the top of this method, which
        // makes `singularTypeForRepo` a no-op re-fold — see #4432.)
        const artifactBacked = host.isArtifactBacked(singularTypeForRepo, request.name);
        // [ADR-0131 D6, #39652] The route: see {@link deleteTakesRepositoryPath},
        // which the boot census asks too ({@link refusesPackagelessRemoval}).
        const useRepoPath = deleteTakesRepositoryPath(host, singularTypeForRepo, artifactBacked);

        // ADR-0008 — overlay-allowed types route through SysMetadataRepository
        // so the delete (a) is wrapped in engine.transaction(), (b) appends a
        // tombstone row to sys_metadata_history, and (c) emits a watch event
        // with a monotonic `seq` for HMR. Non-overlay-allowed types (only
        // reachable in control-plane bootstrap mode where environmentId is
        // undefined) take the legacy raw-engine path below — the repository's
        // `assertAllowed()` whitelist would 403 those deletes.
        if (useRepoPath) {
            // [ADR-0131 D6] Environment-wide: refused above otherwise.
            const repo = host.getOverlayRepo();
            const ref = {
                type: singularTypeForRepo,
                name: request.name,
                org: 'env',
            } as Parameters<typeof repo.delete>[0];
            // [#23165] The refusal of a package-less delete of an item two or
            // more packages hold: the door's own verdict, rethrown as it is by
            // the `catch` below, never re-wrapped as a delete that failed.
            let addressRefusal: Error | undefined;
            // [#23415] The refusal of a table drop another stored row of the
            // object still needs: rethrown as it is, as `addressRefusal` is.
            let dropRefusal: Error | undefined;
            // [ADR-0168 D3.1] The refusal of a removal that moves a default visibility: rethrown as it is.
            let visibilityRefusal: Error | undefined;
            // [ADR-0168 D3.3] The refusal of a removal of an app set's adjustment: rethrown as it is.
            let adjustmentRefusal: Error | undefined;
            // The refusal of a removal whose name stored assignments still carry: rethrown as it is.
            let heldRefusal: Error | undefined;
            // The position a rename moves the holders to, announced once this one is gone.
            let renamedTo: string | undefined;
            // [#44363] The package of the row the removal addresses, once
            // resolved: the conflict row below records it; before, not known.
            let resolvedPackageId: string | null | undefined;

            try {
                const targetState: 'active' | 'draft' = request.state === 'draft' ? 'draft' : 'active';
                // [#23165, ADR-0048] THE ADDRESS of the row this delete removes.
                // It used to be no address at all: `repo.get` and `repo.delete`
                // were handed no package, so each took the first row a
                // package-agnostic `findOne` met — one package's row of an item
                // two packages hold (the other package's row then served, and
                // the receipt said "it no longer exists"), or the package's row
                // when a package-less row sat beside it.
                //
                // Named, the delete removes that package's row and no other
                // package's ([#42323] and, where that package ships the item
                // and stores no row of it, the environment's row its address
                // serves: {@link environmentRowServedAt} below).
                // Naming none, it takes the save door's resolution
                // ({@link packagelessAddress}), read from the rows at the state
                // it removes: the one package those rows are bound to, the
                // package-unbound row when they are bound to none, and a
                // refusal when they are bound to two or more. [#48176] One state
                // differs from the save: {@link bareRemovalTakesEnvironmentRow}
                // takes the unbound row where two enabled packages hold the
                // name. A draft discard
                // reads the draft rows, so it removes the draft that exists,
                // wherever the draft save put it (#11087).
                //
                // [#23495] …except that is not where the draft save puts it: a
                // draft save naming no package writes the draft of the package
                // the item's ACTIVE rows are bound to, so over an item bound to
                // `P` whose only draft is another package's, the discard
                // removed that draft while the save, the read and the token
                // named `P`'s. A draft discard naming no package takes the
                // draft address instead ({@link packagelessDraftAddress}), the
                // one the per-item publish takes: refused when the item's
                // active rows are bound to two or more packages, as the draft
                // save is.
                //
                // Resolved here, below every door that judges the item rather
                // than its row (the organization refusal, the packaged-base
                // door, the creatable check and the `_lock` gate), as the save
                // door orders it. The rows read here are also what the receipt
                // below tells the truth about: what is still stored, and so
                // still served, once this row is gone.
                //
                // [#34681] …except where the read naming no package serves the
                // row-held base of rows bound to two or more packages
                // ({@link packagelessRowHeldBaseAddress}): the delete and the
                // draft discard remove the base's row or draft, as the request
                // naming that base does, and the dependents' rows stay (the
                // receipt below names them).
                //
                // [#43184, #44156] …and every judgment here that answers a
                // request naming no package is asked of the rows that count
                // for one ({@link withoutHiddenRows}): beside an enabled
                // package's item, never a disabled package's row or draft.
                const counted = request.packageId == null && !environmentRowPass
                    ? await withoutHiddenRows(host, singularTypeForRepo, request.name, member)
                    : host;
                // [ADR-0150 D3] …and a refusal or a receipt of such a request
                // names no disabled package among `ids`.
                const namedNoPackage = request.packageId == null && !environmentRowPass;
                const hiddenAmong = (ids: ReadonlyArray<string | null>): HiddenHolderOf | undefined => (namedNoPackage
                    ? hiddenHolderOf(host.engine, singularTypeForRepo, request.name, ids) : undefined);
                let draftAddress = request.packageId == null && targetState === 'draft'
                    ? await host.packagelessDraftAddress(singularTypeForRepo, request.name, member)
                    : undefined;
                // [#42323] …and beside a disabled package's row or draft, while
                // an enabled package ships the item, the package-unbound
                // draft, not the disabled package's
                // ({@link bareRemovalTakesEnvironmentRow}).
                if (draftAddress !== undefined) {
                    const drafts = draftAddress.kind === 'ambiguous'
                        ? await counted.packagelessAddress(singularTypeForRepo, request.name, member, 'draft')
                        : draftAddress.drafts;
                    const holders = draftAddress.kind === 'ambiguous'
                        ? draftAddress.candidates
                        : [...(draftAddress.into !== null ? [draftAddress.into] : []), ...drafts.candidates];
                    if (await bareRemovalTakesEnvironmentRow(counted, {
                        type: singularTypeForRepo, name: request.name, state: 'draft', ...memberOption(member),
                    }, drafts, holders)) draftAddress = { kind: 'draft', key: null, into: null, drafts };
                }
                if (draftAddress?.kind === 'ambiguous') {
                    const base = await packagelessRowHeldBaseAddress(counted, singularTypeForRepo, request.name, member);
                    if (base === undefined) {
                        addressRefusal = packagelessAddressAmbiguityRefusal(
                            'delete', request.type, request.name, draftAddress.candidates,
                            hiddenAmong(draftAddress.candidates),
                        );
                        throw addressRefusal;
                    }
                    request = { ...request, packageId: base };
                    draftAddress = undefined;
                }
                const rowsAtAddress = draftAddress?.drafts ?? await counted.packagelessAddress(
                    singularTypeForRepo, request.name, member, targetState,
                );
                // [#42323, ADR-0150 D3] …and an active delete naming no
                // package, beside a disabled package's row, removes the
                // environment's package-unbound row where the read naming no
                // package serves it ({@link bareRemovalTakesEnvironmentRow}).
                // FROM (`main` dd233996): it removed the disabled package's
                // row, which enabling that package did not bring back.
                const removesEnvironmentRow = environmentRowPass
                    || (request.packageId == null && draftAddress === undefined && targetState === 'active'
                        && await bareRemovalTakesEnvironmentRow(counted, {
                            type: singularTypeForRepo, name: request.name, state: 'active', ...memberOption(member),
                        }, rowsAtAddress, rowsAtAddress.candidates));
                if (removesEnvironmentRow) {
                    // The address is the package-unbound row: no package's row is chosen below.
                } else if (request.packageId == null && draftAddress === undefined && rowsAtAddress.candidates.length > 1) {
                    const base = await packagelessRowHeldBaseAddress(counted, singularTypeForRepo, request.name, member);
                    if (base === undefined) {
                        addressRefusal = packagelessAddressAmbiguityRefusal(
                            'delete', request.type, request.name, rowsAtAddress.candidates, hiddenAmong(rowsAtAddress.candidates),
                        );
                        throw addressRefusal;
                    }
                    request = { ...request, packageId: base };
                }
                // [ADR-0150 D3/D5, red line 2, ruling A] …and the holders the
                // read naming no package counts, as the save door asks them
                // ({@link packagelessHolderRefusal}): two or more enabled holders
                // are refused naming them, and a name only disabled packages hold
                // is refused naming none, never one row removed. Over no stored
                // row too (the delete and the draft discard answered the no-op
                // receipt). A package-unbound row at the address of a name
                // an enabled package holds, or no package holds, is removed
                // as it was.
                //
                // [ADR-0150 D3, the 2026-11-26 note] …but a package-unbound
                // row or draft of a name ONLY disabled packages hold is
                // their customization, hidden with them: the delete and the
                // draft discard are refused, with the enable as the remedy.
                // The delete removed the hidden row, so the next enable
                // served the package's item without it. A draft discard
                // reads the draft rows, so where a package-unbound row or
                // draft is stored it judges the holders over the active
                // rows too, as the draft save does: a customization that is
                // the ACTIVE row, or a holder that holds only an active row,
                // answers that remedy, never `?package=` nor the receipt.
                //
                // [#42323] Not asked of the environment's row a delete naming
                // the shipping package reached: that request names its holder,
                // and the read naming it answered which row it serves.
                if (request.packageId == null && !environmentRowPass) {
                    const active = targetState === 'draft'
                        ? await counted.packagelessAddress(singularTypeForRepo, request.name, member, 'active')
                        : undefined;
                    const holderRefusal = packagelessHolderRefusal(
                        counted, 'delete', request.type, singularTypeForRepo, request.name, member,
                        active !== undefined
                            ? {
                                candidates: [...new Set([...rowsAtAddress.candidates, ...active.candidates])],
                                unbound: rowsAtAddress.unbound,
                                customized: active.unbound,
                            }
                            : rowsAtAddress,
                    );
                    if (holderRefusal) {
                        addressRefusal = holderRefusal;
                        throw addressRefusal;
                    }
                    // [#42826] …and, of every type, the discard of a draft
                    // that is still a disabled package's
                    // ({@link disabledDraftAddressRefusal}), or [#43855] is
                    // hidden with its disabled holders
                    // ({@link hiddenWithDisabledHoldersRefusal}). A discard
                    // that finds no draft keeps its receipt.
                    const disabledRefusal = draftAddress?.kind === 'draft'
                        ? disabledDraftAddressRefusal(host, 'delete', request.type, request.name, draftAddress.key)
                            ?? hiddenWithDisabledHoldersRefusal(counted, 'delete', request.type, singularTypeForRepo, request.name, {
                                target: draftAddress.key,
                                candidates: [...new Set([...rowsAtAddress.candidates, ...(active?.candidates ?? [])])],
                                unbound: draftAddress.key === null,
                            })
                        : undefined;
                    if (disabledRefusal) {
                        addressRefusal = disabledRefusal;
                        throw addressRefusal;
                    }
                    // [#41357, #34402 ruling A 7666203447, ADR-0150 D3] …and the
                    // holders the read naming no package counts beside a
                    // package's OWN stored item of a name another enabled
                    // package ships ({@link ownItemHoldersRefusal}, the plain
                    // read's judgment): two holders, refused naming each, never
                    // the one row removed. The judgment above asks the registry
                    // alone, and an environment kernel whose registry does not
                    // take its stored rows never registers that row, so it
                    // counted the shipper alone and the delete removed the
                    // package's own item while the read refused it. Active rows
                    // only, as the read reads them.
                    //
                    // [#42027] …and a draft discard asks it too: the draft read
                    // naming no package is refused by the same judgment over the
                    // same active rows ({@link readMetaItemFace}), so the discard
                    // that removed the package's own draft there is refused
                    // naming each holder, as the read is. Not where the draft
                    // the discard would remove is the package-unbound one
                    // (`key: null`): it is no holder's draft, a discard naming
                    // either holder never reaches it, so the discard naming
                    // no package removes it, as before.
                    const removesUnboundDraft = targetState === 'draft' && draftAddress !== undefined && draftAddress.kind === 'draft' && draftAddress.key === null;
                    const ownItems = removesUnboundDraft
                        ? undefined
                        : await ownItemHoldersRefusal(counted, singularTypeForRepo, request.name, member);
                    if (ownItems) {
                        const holders = ownItems.refusal.candidates.flatMap((candidate) => (candidate.kind === 'package' ? [candidate.packageId] : []));
                        addressRefusal = packagelessAddressAmbiguityRefusal('delete', request.type, request.name, holders, hiddenAmong(holders));
                        throw addressRefusal;
                    }
                }
                // [#33904, ADR-0150 D4, ruling 6942962369] A delete naming no
                // package of an action whose package-unbound row is the
                // environment's own item, on an object no package's row binds
                // ({@link holdsEnvironmentOwnAction}), removes that row: the
                // environment's own item answers first, as on the read naming
                // no package. It removed the one package's row the rows are
                // bound to, on another object, and left the environment's.
                const environmentAction = request.packageId == null && targetState === 'active' && rowsAtAddress.unbound
                    && singularTypeForRepo === 'action' && rowsAtAddress.candidates.length > 0
                    && holdsEnvironmentOwnAction(singularTypeForRepo, await counted.readItemActiveRows(singularTypeForRepo, request.name));
                const packageId: string | null = request.packageId
                    ?? (environmentAction || removesEnvironmentRow ? null : draftAddress !== undefined ? draftAddress.key : rowsAtAddress.packageId);
                resolvedPackageId = packageId;
                // [ADR-0150 D2, #34401, #34402] Whether a code-shipped item
                // sits under THIS address, which the two receipts below claim: a
                // package's own item of a sealed package-scoped type beside
                // items of the name other namespaces' packages ship has none
                // ({@link isOwnPackageItem}, the verdict its save reads),
                // so removing it removes the item, never resets one.
                //
                // [#38753 (folded delete-receipt finding), #32354] …nor does a
                // name only disabled packages ship ({@link shippedByCountedPackage}).
                const shippedUnderAddress = artifactBacked
                    && !isOwnPackageItem(host.engine, singularTypeForRepo, request.name, packageId)
                    && shippedByCountedPackage(host, singularTypeForRepo, request.name, member);
                // [#38753 (folded delete-receipt finding), #32354] The rows the
                // receipts below say remain: a disabled package's row (or its
                // pair's) is stored but served by no read, so it is never named
                // there ({@link countedRowHolders}). The table drop still counts
                // every stored row.
                const countedCandidates = countedRowHolders(host, singularTypeForRepo, request.name, rowsAtAddress.candidates);
                // Probe first — "no overlay exists" is a success/no-op, not
                // a conflict. The repo would otherwise throw ConflictError.
                const current = await repo.get(ref, { state: targetState, packageId, ...memberOption(member) });
                // [#42323, ADR-0150 D4] A delete naming the package that ships
                // the item and stores no row of it: the environment's
                // package-less row is that package's customization, so where
                // the read naming the package serves it, the delete removes it
                // ({@link environmentRowServedAt}), and the receipt says so. It
                // answered that nothing was deleted. The verdict of that
                // removal is the door's own, rethrown as it is.
                if (!current && targetState === 'active' && request.packageId != null && rowsAtAddress.unbound && !ownRowOnly
                    && await environmentRowServedAt(host, { type: singularTypeForRepo, name: request.name, ...memberOption(member) }, request.packageId)) {
                    try {
                        return await removeEnvironmentRowServedAt(host, request, request.packageId, countedCandidates);
                    } catch (error) {
                        throw (addressRefusal = error as Error);
                    }
                }
                // [ADR-0168 D3.1] Removing the published row of an object extension
                // takes its default visibility with it: only the Setup door does that.
                const visibilityChange = targetState === 'active' && current && singularTypeForRepo === 'object_extension' && !visibilityPass
                    ? objectDefaultVisibilityChange(undefined, current.body) : undefined;
                if (visibilityChange) {
                    throw (visibilityRefusal = objectDefaultVisibilityChangeRefusal('delete', request.name, packageId ?? '', visibilityChange,
                        objectDefaultVisibilityAppDefault((host.engine as { registry?: unknown } | undefined)?.registry, request.name)));
                }
                // [ADR-0168 D3.3] Removing the published row of a permission
                // extension removes the adjustment of an app's permission set:
                // only the Setup door does that. Discarding a draft is not judged.
                // A row over an item a package ships is not an adjustment the
                // Setup door wrote: the repository's own refusal answers it
                // (`NOT_OVERRIDABLE`, #7426), as before.
                if (targetState === 'active' && current && singularTypeForRepo === 'permission_extension' && !adjustmentPass
                    && !artifactBacked && permissionSetAdjustmentChanges(undefined, current.body)) {
                    throw (adjustmentRefusal = permissionSetAdjustmentDoorRefusalError('delete', request.name, packageId ?? ''));
                }
                // [ADR-0168 D3.2] …and removing the published row of a position
                // extension removes the adjustment of an app's position: only
                // the Setup door does that, the same way and with the same
                // exceptions.
                if (targetState === 'active' && current && singularTypeForRepo === 'position_extension' && !positionAdjustmentPass
                    && !artifactBacked && positionAdjustmentChanges(undefined, current.body)) {
                    throw (adjustmentRefusal = positionAdjustmentDoorRefusalError('delete', request.name, packageId ?? ''));
                }
                // [#21899] An origin-gated code-defined item with NO stored row:
                // the delete would remove nothing, and the item itself is not
                // removable at runtime — refused with the package door's own
                // verdict, the one its save gets. Rethrown as it is by the
                // `catch` below.
                if (!current && originGatedRefusal !== null) throw originGatedRefusal;
                // [#23165] A delete NAMING a package that holds no row here, of
                // an item whose other rows are stored: nothing is removed and
                // those rows are still served, so neither the registry heal
                // below nor its "already at artifact default" / "nothing to
                // delete" claim holds. A delete naming none never lands here:
                // it addresses a row the read above found.
                //
                // [#35524, epic ruling 6781691009, contract review S2 option
                // (b)] …and a draft discard naming no package at the row-held
                // base's draft address over a stored package-unbound draft
                // ({@link packagelessRowHeldBaseDraftAddress}): it addresses the
                // base's draft, as the discard naming the base does, so with no
                // base draft it answers that discard's receipt, naming the
                // package-unbound draft still stored, never "No pending draft"
                // while one is. Only that address is `none` with a
                // package-unbound draft stored: `packagelessDraftAddress` makes
                // a stored package-unbound draft the address itself (`draft`,
                // key `null`) wherever it does not move to a base.
                const receiptPackageId = request.packageId
                    ?? (draftAddress?.kind === 'none' && draftAddress.into !== null && rowsAtAddress.unbound
                        ? draftAddress.into
                        : null);
                if (!current && receiptPackageId != null && (countedCandidates.length > 0 || rowsAtAddress.unbound)) {
                    // [#43367, ADR-0146 D11] …and where the row that remains is
                    // the customization the read naming the package serves, kept
                    // because it is removed in the package's pair, the receipt
                    // says where ({@link closedEnvironmentRowRemedy}).
                    const remedy = targetState === 'active' && rowsAtAddress.unbound && !ownRowOnly
                        ? await closedEnvironmentRowRemedy(host, { type: singularTypeForRepo, name: request.name, ...memberOption(member) }, receiptPackageId)
                        : '';
                    const hidden = hiddenAmong([receiptPackageId, ...countedCandidates]);
                    const boundTo = holderPhrase(receiptPackageId, hidden, `package '${receiptPackageId}'`);
                    return {
                        success: true,
                        reset: false,
                        message: targetState === 'draft'
                            ? `No pending draft of ${request.type}/${request.name} is bound to ${boundTo}, so nothing was discarded: ${remainingRowsPhrase(countedCandidates, rowsAtAddress.unbound, 'draft', hidden)}.`
                            : `No row of ${request.type}/${request.name} is bound to ${boundTo}, so nothing was deleted: ${remainingRowsPhrase(countedCandidates, rowsAtAddress.unbound, 'row')}.${remedy}`,
                    };
                }
                // [#23495] …and a draft discard naming no package, of an item
                // bound to a package that holds no draft at that package's
                // address while other packages' drafts are stored: nothing is
                // discarded, and the receipt names what remains rather than
                // claiming no draft exists.
                if (!current && draftAddress?.kind === 'none' && draftAddress.into !== null && countedCandidates.length > 0) {
                    const hidden = hiddenAmong([draftAddress.into, ...countedCandidates]);
                    return {
                        success: true,
                        reset: false,
                        message: `No pending draft of ${request.type}/${request.name} is bound to ${holderPhrase(draftAddress.into, hidden, `package '${draftAddress.into}'`)}, the package its published rows are bound to and the draft a discard that names no package removes, so nothing was discarded: ${remainingRowsPhrase(countedCandidates, rowsAtAddress.unbound, 'draft', hidden)}.`,
                    };
                }
                if (!current) {
                    // Self-heal: even with no overlay row, a stale runtime
                    // shadow may linger in the registry (e.g. pollution from
                    // before this fix shipped) — drop it so the artifact
                    // view really IS the default we claim below.
                    //
                    // [#6780] The organization is passed, and this branch is where it
                    // matters MOST: with no row to delete, an org that never
                    // customized anything at all could evict the env-wide
                    // plain-key entry with a single no-op DELETE. Measured on
                    // `origin/main`: receipt `{reset: false, "nothing to
                    // delete"}` and `registry.getItem('view','shared_grid')`
                    // → `undefined`, the env-wide row untouched in
                    // `sys_metadata`. A gate applied only to the delete-ful
                    // branch below would have left this door standing open.
                    if (targetState === 'active') {
                        // [#32366] At the address the delete resolved.
                        await host.restoreArtifactRegistryView(request.type, request.name, null, packageId, member);
                    }
                    return {
                        success: true,
                        reset: false,
                        // #5927 — "already at artifact default" presumes an
                        // artifact default EXISTS to be at. When nothing is
                        // shipped under this (type, name), the absent overlay
                        // row is the absence of the whole item, and the miss
                        // says that instead of naming a baseline that was
                        // never there. The draft leg claimed neither and is
                        // unchanged, verbatim.
                        message: targetState === 'draft'
                            ? `No pending draft for ${request.type}/${request.name}.`
                            : shippedUnderAddress
                                ? `No customization overlay found for ${request.type}/${request.name} — already at artifact default.`
                                : `No ${singularTypeForRepo} '${request.name}' found — nothing to delete.`,
                    };
                }

                // [#23165] What is still stored at this address once this row
                // is gone, from the rows the address read already holds. Read
                // by the table drop's verdict just below and by the receipt.
                const remainingPackages = rowsAtAddress.candidates.filter((id) => id !== packageId);
                const unboundRemains = rowsAtAddress.unbound && packageId !== null;
                const remains = remainingPackages.length > 0 || unboundRemains;
                // [#38753 (folded delete-receipt finding)] …and what the receipt says remains.
                const remainingCounted = countedCandidates.filter((id) => id !== packageId);
                const countedRemains = remainingCounted.length > 0 || unboundRemains;
                // [#23415] The table drop, decided ONCE, before anything is
                // written: an object's table goes only with its last stored
                // row. A `dropStorage` delete that would leave another row of
                // the object stored, and served over this table, is refused
                // whole — see {@link dropStorageRemainingRowsRefusal}.
                const dropsStorage = host.shouldDropStorage(request.type, request.name, request.dropStorage, targetState);
                if (dropsStorage && remains) {
                    dropRefusal = host.dropStorageRemainingRowsRefusal(
                        singularTypeForRepo, request.name, packageId, remainingPackages, unboundRemains, hiddenAmong([packageId, ...remainingPackages]),
                    );
                    throw dropRefusal;
                }
                // A position or permission set that people still hold, or a
                // datasource with objects on it, is not deleted (`protocol-held-name.ts`): judged once every other
                // door passed, before anything is written. A reset to the
                // shipped definition is not judged, nor is a draft discard.
                if (targetState === 'active' && request.heldNameExemption === undefined) {
                    ({ refusal: heldRefusal, renamedTo } = await heldNameDeleteVerdict(host, {
                        singularType: singularTypeForRepo, name: request.name, packageId,
                        stillShipped: shippedUnderAddress, ...(request.actor ? { actor: request.actor } : {}),
                    }));
                    if (heldRefusal) throw heldRefusal;
                }

                // [#43341, ADR-0150 D3] A delete naming no package never removes
                // a disabled package's row, of any type: refused `409` with the
                // enable as the remedy ({@link disabledPackageRowRemovalRefusal}).
                // Asked last, so a delete refused before this rule keeps its
                // answer. FROM (`main` 2fab9d55): it removed that row, which no
                // read naming no package shows, and enabling the package did
                // not bring it back.
                if (request.packageId == null && packageId !== null && targetState === 'active') {
                    addressRefusal = disabledPackageRowRemovalRefusal(
                        host, singularTypeForRepo, request.name, packageId, rowsAtAddress.unbound,
                    );
                    if (addressRefusal) throw addressRefusal;
                }
                // [#43855, #37499, ADR-0150 D3] …nor the row stored under no
                // package that customizes a disabled package's item, of the
                // types `packagelessHolderRefusal` above declines to judge
                // ({@link hiddenWithDisabledHoldersRefusal}). FROM (`main`
                // cce5f1d7): it removed that row, so the next enable served
                // the item without it. A delete that finds no row keeps its
                // receipt.
                if (request.packageId == null && packageId === null && targetState === 'active' && rowsAtAddress.unbound) {
                    addressRefusal = hiddenWithDisabledHoldersRefusal(host, 'delete', request.type, singularTypeForRepo, request.name, {
                        target: null, candidates: rowsAtAddress.candidates, unbound: true,
                    });
                    if (addressRefusal) throw addressRefusal;
                }

                // Last-write-wins parent resolution unless the caller pinned
                // an explicit version (Studio's "Reset" button is unpinned;
                // a future "delete vN" flow can pass parentVersion).
                // [#21207] A pinned version is a caller's token, compared in
                // keyed form against the current stored head
                // (`storedParentForToken`); the repository's lock then runs on
                // the stored value. A token naming no current head throws a
                // `ConflictError`, answered by the conflict branch below.
                const parentVersion: string = typeof request.parentVersion === 'string'
                    ? ((await host.storedParentForToken(ref, request.parentVersion, current.hash)) ?? current.hash)
                    : current.hash;

                // [ADR-0159 D5, card ② item 5] A `form` reset or delete also
                // removes the old-shape row that carries the form at the same
                // address, in the same transaction (the repository's `delete`
                // joins it). ⛔ Form content only.
                let removedOldShapeRows: OldShapeFormRowRemoval[] = [];
                const formRowRemoval = targetState === 'active' && singularTypeForRepo === 'form';
                const deleteFormAware = async (del: () => Promise<any>): Promise<any> => {
                    if (!formRowRemoval) return del();
                    const run = async () => {
                        const removed = await del();
                        removedOldShapeRows = await applyOldShapeFormRowRemovals(host, {
                            name: request.name,
                            packageId: packageId ?? null,
                            actor: request.actor ?? null,
                            source: 'protocol.deleteMetaItem',
                        });
                        return removed;
                    };
                    return typeof host.engine?.transaction === 'function' ? retireOverlayCacheOnRollback(host.engine, () => host.engine.transaction!(run)) : run();
                };
                // [#48252] Read while the object is registered: the heal below takes it out.
                const droppedStorage: DroppedObjectStorage | undefined = dropsStorage
                    ? { storage: host.engine.objectStorageOf?.(request.name, current.body), definition: current.body, locales: request.userTextLocales }
                    : undefined;
                const result = await deleteFormAware(() => repo.delete(ref, {
                    parentVersion,
                    // #4556 — NULL, not 'system', for an actor-less delete.
                    actor: request.actor ?? null,
                    // The change note the tombstone records
                    // (`DeleteMetaItemRequestSchema.message`); absent, none.
                    ...(request.message !== undefined ? { message: request.message } : {}),
                    source: 'protocol.deleteMetaItem',
                    // #5927 — was an inline `this.isArtifactBacked(...)` call
                    // with these exact arguments; now reads the method-scoped
                    // binding the receipts share. Same fact, one call fewer.
                    // [#28412] The pair's row of a declared override
                    // ({@link isPairRowRemoval}; [#30062] every open type)
                    // is removed as the declared save wrote it: runtime-only.
                    // Every other removal keeps the intent main gave it.
                    // [ADR-0150 D2, #34402 ruling A] A package's own item
                    // beside items of the name packages it has no claim on
                    // ship removes no shipped item, so the store judges a
                    // runtime removal. Judged on the row this delete removes
                    // ({@link isOwnPackageItemRow}, the verdict the reads and
                    // the registry slot give that row): a row whose body
                    // declares `overrides` is a customization of a shipped
                    // item, never an item of its own, and keeps the sealed
                    // removal (#32552).
                    intent: artifactBacked && !pairRowRemoval
                        && !isOwnPackageItemRow(host.engine, singularTypeForRepo, request.name,
                            { package_id: packageId, metadata: current.body })
                        ? 'override-artifact'
                        : 'runtime-only',
                    state: targetState,
                    // [#23165] The row the probe read, by its key — never the
                    // repository's "any package" match, which takes the first
                    // row it meets.
                    packageId,
                    ...memberOption(member),
                }));
                await healOldShapeFormRowRemovals(host, removedOldShapeRows);

                // Heal the registry: drop the overlay's runtime shadow so the
                // packaged artifact is visible again (all kernels), and on
                // control-plane kernels also refresh from MetadataService —
                // see {@link restoreArtifactRegistryView}. Draft discards
                // skip this: drafts never hydrate into the registry, and the
                // still-active overlay (if any) must keep its shadow.
                //
                // [#6780] SCOPED by the same organization the row was deleted with,
                // so the registry's view cannot disagree with the row's scope
                // — the sibling rule the write side states in
                // {@link applyRegistryWriteThrough}. Org A resetting ITS OWN
                // overlay used to retire the plain-key entry belonging to the
                // ENV-WIDE row, i.e. one tenant's "reset to default" blanked
                // the item for every other tenant and the control plane.
                //
                // [#32958] The object's stored computed fields as served BEFORE
                // the heal: removing an `object_extension` hands the object
                // back the definition beneath it, which can give a stored
                // computed field another expression.
                // What the fill below diffs against, as the save door captures
                // before its write-through and the revert door before its
                // removal limb's heal. A draft discard changes nothing served.
                const storedExpressions = targetState === 'active'
                    ? captureStoredExpressionChange(host.engine, singularTypeForRepo, request.name)
                    : undefined;
                if (targetState === 'active') {
                    // [#32366] For the package of the row it deleted.
                    await host.restoreArtifactRegistryView(request.type, request.name, null, packageId, member);
                }

                // Storage teardown (opt-in): drop the now-orphaned physical table
                // for a discarded object so a publish-to-preview leaves no residue.
                // [#23415] Decided above; reached only when this was the
                // object's last stored row.
                const storageLeft = dropsStorage
                    ? await host.dropObjectStorage(singularTypeForRepo, request.name, droppedStorage)
                    : undefined;

                // ADR-0010 — success audit (best-effort).
                await host.recordMetadataAudit({
                    type: request.type,
                    name: request.name,
                    organizationId: null,
                    // [#44363] The package of the row this delete removed; an
                    // empty string names none, so it is not known.
                    ...(packageId !== '' ? { packageId } : {}),
                    operation: 'delete',
                    outcome: 'allowed',
                    code: 'ok',
                    ...(request.actor ? { actor: request.actor } : {}),
                    source: 'protocol.deleteMetaItem',
                    note: targetState,
                });

                // [ADR-0094] Awaited projection: a delete may retire the
                // derived record OR reset it to the artifact baseline — the
                // projector re-reads the layered state and decides.
                const deleteProjection = await host.runMutationProjector({
                    type: singularTypeForRepo,
                    name: request.name,
                    state: 'deleted',
                    organizationId: null,
                    // [#31698] The row this delete removed (ADR-0150 D4).
                    ...projectorEventPackage(singularTypeForRepo, packageId),
                    ...(singularTypeForRepo === 'flow' && targetState === 'draft' ? { deletedState: 'draft' as const } : {}),
                });
                host.emitMetadataMutation({
                    type: singularTypeForRepo,
                    name: request.name,
                    state: 'deleted',
                    organizationId: null,
                    ...mutationEventMember(singularTypeForRepo, member),
                    // [#32451] The package of the row it deleted, as the heal above.
                    ...mutationEventPackage(packageId),
                });
                // The renamed position is announced as its own save announces it,
                // awaited, so its holders have moved when this door answers.
                if (renamedTo !== undefined) {
                    await host.emitMetaItemPublished({ type: singularTypeForRepo, name: renamedTo, organizationId: null });
                }
                // [#32958] A stored computed field the removal made compute
                // something new (the extended object's own expression handed
                // back by a removed `object_extension`) is filled over the
                // object's existing rows by the save door's fill
                // (`protocol-stored-expression-fill.ts`, the one fill path),
                // and reported per field on the omitted-when-empty
                // `advisories`. After the audit row and the event, before the
                // answer, as the save door orders it. A removed `object`
                // serves no field afterwards, so it changes none and reads no
                // row (its table may be gone with it). The delete itself is
                // never failed by its fill.
                const advisories = [...await fillStoredExpressionChange(storedExpressions), ...(storageLeft ? [storageLeft] : [])];
                const deletedPackage = packageId !== null ? ` (package=${packageId})` : '';
                // [#44202] The package-less row left beside it may be what shows now.
                const shownAgain = targetState === 'active' && unboundRemains
                    ? await olderCustomizationShownAgain(host, { type: singularTypeForRepo, name: request.name, ...memberOption(member) }, shippedUnderAddress)
                    : '';
                return {
                    success: true,
                    reset: true,
                    seq: result.seq,
                    ...(deleteProjection ? { projectionApplied: deleteProjection } : {}),
                    // Omitted, never `[]`, when there is nothing to report: a
                    // clean delete's answer bytes are unchanged.
                    ...(advisories.length > 0 ? { advisories } : {}),
                    // #5927 — the same split #5265/PR #5926 made on the save
                    // side, on the reset path. `artifactBacked` is exactly the
                    // difference between the two things a delete can be:
                    //
                    //   • override-artifact — a code-shipped artifact sits
                    //     under this (type, name). Removing the row really
                    //     does lift a customization layer and really does
                    //     leave the packaged default in force; the sentence is
                    //     literally true and is unchanged, byte for byte.
                    //   • runtime-only — nothing is underneath. The row WAS
                    //     the item, and after this delete it does not exist in
                    //     any layer. Telling an admin who just deleted an
                    //     `object`/`flow`/`hook` they created that it was
                    //     "reset to artifact default" points them at a
                    //     baseline that has never existed.
                    //
                    // The draft leg discards a pending draft and never claimed
                    // a reset, so it is unchanged. `[seq=…]` stays on every
                    // branch — HMR cursors read it.
                    //
                    // [#23165] Both active sentences claim what is left once
                    // this row is gone, and that is true only when no other row
                    // of the item is stored at this address: a delete of one
                    // package's row leaves another package's row, or the
                    // package-less row beside it, stored and served. Then the
                    // receipt names what remains instead. A delete of a
                    // package's row names the package, as the save receipt
                    // does; a delete of the package-unbound row with nothing
                    // left reads byte for byte as before.
                    //
                    // [#23657] The draft discard names the package of the
                    // draft it removed too, as the draft save's receipt names
                    // the package it wrote into; a package-unbound draft's
                    // discard reads byte for byte as before.
                    message: (request.state === 'draft')
                        ? `Draft discarded${deletedPackage} — ${request.type}/${request.name}. [seq=${result.seq}]`
                        : shippedUnderAddress
                            ? (countedRemains
                                ? `Customization overlay deleted${deletedPackage} — ${request.type}/${request.name} still carries another overlay: ${remainingRowsPhrase(remainingCounted, unboundRemains, 'row')}.${shownAgain} [seq=${result.seq}]`
                                : `Customization overlay deleted${deletedPackage} — ${request.type}/${request.name} reset to artifact default. [seq=${result.seq}]`)
                            : (countedRemains
                                ? `Deleted ${singularTypeForRepo} '${request.name}'${deletedPackage}, and it still exists: ${remainingRowsPhrase(remainingCounted, unboundRemains, 'row')}.${shownAgain} [seq=${result.seq}]`
                                : `Deleted ${singularTypeForRepo} '${request.name}'${deletedPackage} — it no longer exists. [seq=${result.seq}]`),
                };
            } catch (err: any) {
                // [#21899] The door's own verdict, not a store failure: it
                // leaves with its envelope and sentence, never re-wrapped as an
                // overlay delete that failed.
                if (
                    err === originGatedRefusal
                    || (addressRefusal !== undefined && err === addressRefusal)
                    || (dropRefusal !== undefined && err === dropRefusal)
                    || (visibilityRefusal !== undefined && err === visibilityRefusal)
                    || (adjustmentRefusal !== undefined && err === adjustmentRefusal)
                    || (heldRefusal !== undefined && err === heldRefusal)
                ) throw err;
                if (err instanceof ConflictError) {
                    // [#21207] Keyed values or none in the text and attributes.
                    const conflict = await host.metadataConflictRefusal(
                        err,
                        `${request.type}/${request.name}`,
                        `${request.type}/${request.name} has been modified since you loaded it.`,
                    );
                    // [#44363] The entry with the package of the row the removal addressed.
                    await host.recordMetadataAudit({
                        ...host.optimisticConflictAuditEntry({
                            type: request.type,
                            name: request.name,
                            operation: 'delete',
                            ...(request.actor ? { actor: request.actor } : {}),
                            source: 'protocol.deleteMetaItem',
                            expectedParent: err.expectedParent,
                            actualHead: err.actualHead,
                        }),
                        ...(resolvedPackageId !== undefined && resolvedPackageId !== '' ? { packageId: resolvedPackageId } : {}),
                    });
                    throw conflict;
                }
                // [#8136] The message quotes `err` only when `err` DECLARED
                // itself a caller-facing refusal — see {@link
                // declaresClientRefusal}. Every engine touch in the `try` above
                // (`repo.get`, `repo.delete`, `restoreArtifactRegistryView`,
                // `dropObjectStorage`, `recordMetadataAudit`, the projector)
                // can land a bare driver `Error` in this catch, and this exit
                // used to interpolate it whole.
                const e = new Error(overlayDeleteFailureMessage(err, request.type, request.name));
                (e as any).status = err?.status ?? 500;
                // The withheld text is not lost, it is relocated: `cause` is
                // what `handleRouteError` / `logWithheldServerFault` print, the
                // same posture {@link metadataStoreUnavailableError} takes.
                (e as any).cause = err;
                // [#7426] …and the SAME treatment for `code`, gated on the
                // declared vocabulary. This is the exit a control-plane
                // kernel's repository refusal leaves by — `NOT_OVERRIDABLE` /
                // 403 for a `supportsOverlay: false` type — and until now only
                // its `status` made it out. See {@link carryCatalogedErrorCode}
                // for why an unconditional copy is the wrong shape here.
                carryCatalogedErrorCode(e, err);
                // [#12536] …and the same for the mark (commit 79c46da90). A hook that
                // refused this delete in its own words wrote that text for the
                // END USER; dropping it here destroys the channel exactly the
                // way the store-unavailable wrapper used to, one exit over.
                // Only the marked field is copied — the sentence selection
                // above stays #8136's, unchanged.
                carryDeclaredUserMessage(e, err);
                throw e;
            }
        }

        // ── Legacy raw-engine path: reachable in control-plane bootstrap
        // (`environmentId === undefined`) for a code-only type — one whose
        // registry entry sets BOTH `allowEnvironmentOverlay: false` and
        // `allowRuntimeCreate: false` (today `queue` and `api`, among others). No history
        // row, no watch event — these types don't participate in the
        // change-log model, and `SysMetadataRepository.assertAllowed()` would
        // 403 the delete outright.
        //
        // #5264 — THIS ONE IS ALIVE. `saveMetaItem` used to carry a branch of
        // the same shape; that one was deleted because #5086 (PR #5263) put an
        // unconditional code-only refusal in front of it, on every kernel.
        // The delete side was left ungated ON PURPOSE by that same PR, and the
        // asymmetry is the point: refusing to CREATE a code-only row is a new
        // guarantee, while REMOVING a code-only row that predates the refusal
        // is the repair action the guarantee depends on. Note where the gate
        // above stops — the two-tier delete authorization runs only when
        // `environmentId !== undefined`, so on a control-plane kernel a
        // code-only delete arrives here with `useRepoPath === false` and this
        // is the only code that can serve it.
        //
        // So: do not "clean up the symmetry" by deleting this the way #5264
        // deleted its twin, and do not gate it to match `saveMetaItem` —
        // either would strand the very rows #5263 made unwritable. If it ever
        // does become unreachable, the proof has to come from the delete
        // side's own gates, not from the save side's.
        const scopedWhere: Record<string, unknown> = {
            type: request.type,
            name: request.name,
        };

        try {
            // [#21908, ADR-0096 D5] The explicit system opt-in on the read and
            // the delete: a platform store row the delete door already
            // authorized the caller to remove, addressed by the protocol's own
            // `scopedWhere` and then by id. Principal-less, the engine refuses
            // both.
            //
            // [#46404, ADR-0150 D3] Every row of the name, then the one this
            // request addresses ({@link codeOnlyRowToRemove}).
            const rows = await host.findEnvironmentRows('sys_metadata', { where: scopedWhere, context: { isSystem: true } });
            const existing = codeOnlyRowToRemove(host.engine, request, rows);
            const discardsDraft = request.state === 'draft';
            // What a receipt says remains at this address: rows of the state
            // removed, never a disabled package's, as the repository path's.
            const others = rows.filter((row) => row !== existing && (row.state === 'draft') === discardsDraft).map(rowSlotOf);
            const remaining = countedRowHolders(
                host, singularTypeForRepo, request.name, [...new Set(others.filter((id): id is string => id !== null))].sort(),
            );
            const unboundRemains = others.includes(null);
            const namedBesideOthers = request.packageId != null && (remaining.length > 0 || unboundRemains);
            if (!existing) {
                if (namedBesideOthers) {
                    return {
                        success: true,
                        reset: false,
                        message: discardsDraft
                            ? `No pending draft of ${request.type}/${request.name} is bound to package '${request.packageId}', so nothing was discarded: ${remainingRowsPhrase(remaining, unboundRemains, 'draft')}.`
                            : `No row of ${request.type}/${request.name} is bound to package '${request.packageId}', so nothing was deleted: ${remainingRowsPhrase(remaining, unboundRemains, 'row')}.`,
                    };
                }
                if (discardsDraft) {
                    return { success: true, reset: false, message: `No pending draft for ${request.type}/${request.name}.` };
                }
                return {
                    success: true,
                    reset: false,
                    // #5927 — same split as the repository path's miss above.
                    message: artifactBacked
                        ? `No customization overlay found for ${request.type}/${request.name} — already at artifact default.`
                        : `No ${singularTypeForRepo} '${request.name}' found — nothing to delete.`,
                };
            }
            await host.engine.delete('sys_metadata', { where: { id: existing.id }, context: { isSystem: true } });

            // Storage teardown (opt-in) — see the repo-path branch above.
            {
                const targetState: 'active' | 'draft' = request.state === 'draft' ? 'draft' : 'active';
                if (host.shouldDropStorage(request.type, request.name, request.dropStorage, targetState)) {
                    await host.dropObjectStorage(pluralToSingular(request.type), request.name);
                }
            }

            // [#6780] The legacy path deletes under the SAME org predicate it
            // built into `scopedWhere` above, so the heal reads its scope from
            // the same place. Reachable only on a control-plane kernel for a
            // code-only type, which is exactly the kernel whose registry every
            // org shares — the narrowest path and the widest blast radius.
            if (request.state !== 'draft') {
                await host.restoreArtifactRegistryView(
                    request.type,
                    request.name,
                    null,
                    // [#32366] The package the deleted row was bound to.
                    boundPackageOf(existing.package_id) ?? null,
                );
            }

            // [ADR-0094] Awaited projection — the SAME call {@link
            // deleteMetaItem}'s repository branch already makes above
            // (`state: 'deleted'`), now made from the legacy exit too: a
            // delete may retire the derived record or reset it to the
            // artifact baseline, and the projector re-reads the layered
            // state to decide either way. Awaited BEFORE the emit below, the
            // order `saveMetaItem`'s comment establishes.
            const legacyDeleteProjection = await host.runMutationProjector({
                type: singularTypeForRepo,
                name: request.name,
                state: 'deleted',
                organizationId: null,
            });

            // [#14179] A real deletion announces itself on the ONE choke
            // point, {@link emitMetadataMutation} — the repository path's
            // row-deleted exit does, and this one performs the same removal
            // (the row goes, the storage may go, the registry view is healed)
            // for the code-only types that path cannot serve. Mirrors that
            // sibling exactly: same `state: 'deleted'`, same singular key,
            // same org scope this branch deleted under. Only the exit that
            // really removed a row emits; the row-absent miss above returns
            // before this line and stays silent, as its repository twin does.
            host.emitMetadataMutation({
                type: singularTypeForRepo,
                name: request.name,
                state: 'deleted',
                organizationId: null,
                // [#32451] The package the deleted row was bound to, as the heal above.
                ...mutationEventPackage(existing.package_id),
            });

            return {
                success: true,
                reset: true,
                // #5927 — same split as the repository path's success above.
                // This branch carries no `[seq=…]`: it writes no history row
                // and emits no watch event (see the block comment opening this
                // path), so there is no cursor to report. That asymmetry is
                // pre-existing and deliberate — the split does not touch it.
                ...(legacyDeleteProjection ? { projectionApplied: legacyDeleteProjection } : {}),
                //
                // [#46404] A draft discard, and a delete naming a package
                // beside another row, say what the repository path says there.
                message: discardsDraft
                    ? `Draft discarded${rowSlotOf(existing) !== null ? ` (package=${rowSlotOf(existing)})` : ''} — ${request.type}/${request.name}.`
                    : namedBesideOthers
                        ? (artifactBacked
                            ? `Customization overlay deleted (package=${request.packageId}) — ${request.type}/${request.name} still carries another overlay: ${remainingRowsPhrase(remaining, unboundRemains, 'row')}.`
                            : `Deleted ${singularTypeForRepo} '${request.name}' (package=${request.packageId}), and it still exists: ${remainingRowsPhrase(remaining, unboundRemains, 'row')}.`)
                        : artifactBacked
                            ? `Customization overlay deleted — ${request.type}/${request.name} reset to artifact default.`
                            : `Deleted ${singularTypeForRepo} '${request.name}' — it no longer exists.`,
            };
        } catch (err: any) {
            // [#8136] Same rule as the repository path's exit above — one
            // sentence-selection rule for both, so the envelope does not vary
            // by which path served the delete. This path is deliberately
            // ungated (#5264), so in practice everything reaching here is a
            // fault and nothing is quoted; the shared helper is what keeps that
            // true if a declared refusal ever does arrive.
            const e = new Error(overlayDeleteFailureMessage(err, request.type, request.name));
            (e as any).status = 500;
            (e as any).cause = err;
            // [#7426] The SECOND re-wrap exit, and it gets the same `code` rule
            // — otherwise the verb would answer an envelope that varies by
            // which path served the delete, which is harder to reason about
            // than the gap it replaced. Only refusals cannot arrive here (this
            // path is deliberately ungated, #5264), so in practice what it
            // carries is an engine code the ledger registered; the literal 500
            // stays as it is, for the reason {@link carryCatalogedErrorCode}
            // gives.
            carryCatalogedErrorCode(e, err);
            // [#12536] The second exit gets the mark carry too, for the reason
            // the `code` carry gives: the envelope must not vary by which path
            // served the delete.
            carryDeclaredUserMessage(e, err);
            throw e;
        }
    }

    /** The body of `ObjectStackProtocolImplementation#loadMetaFromDb`; the method's docblock there is its contract. */
    static async loadMetaFromDb(host: Pick<ProtocolHost, 'classifyObjectContribution' | 'convertStoredItem' | 'engine' | 'ensureOverlayMembersBackfilled' | 'environmentId' | 'findEnvironmentRows' | 'hydrateOverlayIntoRegistry' | 'isArtifactBacked' | 'isHostCodeDatasource' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'isUnservedSealedOverlay' | 'originGatedRemovalRefusal' | 'overlayPackageMismatchError' | 'packagedArtifactOwner' | 'packagedBaseRefusal' | 'packagelessAddress' | 'registryAllowsOverlay' | 'reportPageRequiresAbsentAtLoad' | 'reportSealedOverlayRows' | 'resolveSduiManifest' | 'shippedArtifactsOf' | 'storeHydratedIntoRegistry'>, options: { holdSealedOverlayReport?: boolean } = {}): Promise<{ loaded: number; errors: number; invalid: number; storeUnavailable: boolean; notRead: Array<{ type: string; name: string; packageId: string | null }>; unservedObjects: Array<{ name: string; packageId: string | null; fields: string[] }>; retiredFieldNotice?: () => string | undefined; sealedOverlayReport?: () => void }> {
        let loaded = 0;
        let errors = 0;
        let invalid = 0;
        /**
         * [#47834] The rows whose content is not in the registry after this load,
         * each with its address, so a caller about to act on "nothing declares
         * this" can say which definition it did not read.
         */
        const notReadRows: Array<{ type: string; name: string; packageId: string | null }> = [];
        const packageIdOf = (record: { package_id?: unknown }): string | null =>
            typeof record.package_id === 'string' && record.package_id !== '' ? record.package_id : null;
        const notRead = (record: { type?: unknown; name?: unknown; package_id?: unknown }): void => {
            notReadRows.push({ type: pluralToSingular(String(record.type)), name: String(record.name), packageId: packageIdOf(record) });
        };
        /**
         * [#47834] The object rows this loop skips because a package ships the
         * object (`isUnservedSealedOverlay`), each with the fields it declares:
         * their columns are in the table, with values, and nothing served names them.
         */
        const unservedObjects: Array<{ name: string; packageId: string | null; fields: string[] }> = [];
        const notServed = (record: { type?: unknown; name?: unknown; package_id?: unknown; metadata?: unknown }): void => {
            try {
                const body = (typeof record.metadata === 'string' ? JSON.parse(record.metadata) : record.metadata) as { fields?: unknown } | null;
                const fields = body?.fields ?? {};
                unservedObjects.push({
                    name: String(record.name), packageId: packageIdOf(record),
                    fields: Array.isArray(fields) ? fields.flatMap((f) => (typeof f?.name === 'string' ? [f.name] : [])) : Object.keys(fields),
                });
            } catch {
                notRead(record);
            }
        };
        /** The rows whose text names a field the platform no longer adds, kept for `retiredFieldNotice`. */
        const namingRetired: any[] = [];
        /** #5897 — see the TSDoc: set only on the non-benign outer-catch branch. */
        let storeUnavailable = false;
        let sealedOverlayReport: (() => void) | undefined;
        // [#23298] From here on the registry takes this kernel's stored rows,
        // so a write registers its live body as this load registers each row
        // ({@link registryTakesStoredRows}). Set on the call, not on the read's
        // outcome: a store this load could not read is still the store whose
        // rows this registry takes.
        host.storeHydratedIntoRegistry = true;
        try {
            // [ADR-0131 D6/D7] The environment's rows only. The family declares
            // no organization column, so the predicate cannot name it; on a
            // database the ceremony has not migrated (an `os migrate` boot, the
            // ceremony's own among them — `os serve` refuses one) a legacy
            // organization's rows are left out off the physical column, never
            // registered as the environment's ({@link findEnvironmentRows}).
            const where: Record<string, unknown> = {
                state: 'active',
            };
            const records = await host.findEnvironmentRows('sys_metadata', { where });
            // [#41414] child FK grid keys land on the parent row's group; [#41948]
            // a page reads no object row this loop skips (`isUnservedSealedOverlay`).
            // [#42314 item 2] Every object row is answered, so none converts twice.
            const objectBatch = storedObjectRowsBatch(records, undefined, {
                declinesObjectRow: (name) => host.isUnservedSealedOverlay('object', name),
                answerEveryObjectRow: true,
            });
            // Asked even when no row came back: the verdict on a migrated or
            // fresh store ("no column") is remembered for the process, so the
            // reads and writes after boot — some inside a transaction — never
            // need the raw seam there.
            if (records.length === 0) {
                await readLegacyOrganizationRows(
                    (host.engine as { getDriverForObject?: (objectName: string) => unknown }).getDriverForObject?.('sys_metadata'),
                );
            }
            // [#22877] The table answered, so it is provisioned: give rows stored
            // before `bundle_member` existed their body's member now, before any
            // by-name read or write can address them. Hydration below reads the
            // bodies, not the column, so the order between the two is free.
            await host.ensureOverlayMembersBackfilled();
            // [#20312] ADR-0080 §5 — a page's `requires` is validated at save
            // AND at load. The deployment's manifest, read once for this load
            // through the key the save door reads per publish (one channel,
            // never a second reader), and only when a stored page is in hand.
            // It is readable here on the host that registers it: `os serve`
            // registers it before any plugin inits, and this hydration runs in
            // `ObjectQLPlugin.start()`, after every init. A host that registers
            // nothing gets `undefined` and no page is judged — the save door's
            // posture on that host, announced by the host at boot.
            const sduiManifest = (records as Array<{ type?: unknown }>).some(
                (r) => pluralToSingular(String(r.type)) === 'page',
            ) ? host.resolveSduiManifest() : undefined;
            /** [ADR-0131 D6] The stored rows that read as overlays of sealed managed content here, for the report. */
            const sealedOverlays: any[] = [];
            /**
             * Does a read serve this stored row of a shipped name all the same?
             * Asked twice of a row: here, and when the report is made.
             *
             * [#28771, ADR-0146 D2] It does when the served-override rule serves
             * it: the shipping package's declared `.custom` override IS served
             * (and, for a flow, armed), so a line saying "no read serves them …
             * delete the stored row" would prescribe deleting the live
             * customization. The one predicate, on the row's `package_id`
             * column. The census only: what this loop loads is unchanged.
             *
             * [ADR-0150 D4, #32552, #33131] Judged as the reads judge it
             * (`declinesStoredRow`): against every package that ships the name
             * ({@link someShipperOf}), so a second holder's served override is
             * not named for deletion, for a flow, an action and the six sealed
             * types alike ({@link servesSealedOverrideRow}). Any other type
             * keeps the name's first-registered shipper.
             *
             * [#34402 ruling A, ADR-0150 D2] It does when the row is a package's
             * OWN item of the name ({@link isOwnPackageItemRow}): it overlays
             * nothing a package ships, and the reads serve it at its own
             * package's address. That verdict reads the row's package in the
             * registry. [#45525] A package made at run time comes back from
             * `sys_packages` only after this load, so a "no" given here is not
             * final: {@link ObjectStackProtocolImplementation.loadMetaFromDb}.
             */
            const servedByItsPackage = (record: any): boolean => {
                const type = pluralToSingular(record.type);
                const name = String(record.name);
                if (isOwnPackageItemRow(host.engine, type, name, record)) return true;
                const servedOverrideOf = (base: string | undefined) => isServedOverrideRowOf(
                    record as ServedOverrideRow, base, installedManifestsOfEngine(host.engine),
                );
                const perShipperType = ['flow', 'action'].includes(canonicalMetaType(type)) || servesSealedOverrideRow(type);
                return perShipperType
                    ? someShipperOf(host, type, name, servedOverrideOf)
                    : servedOverrideOf(host.packagedArtifactOwner({ type, name }));
            };
            for (const record of records) {
                /** [#39401] Why the current schema refuses this row, when it is an `object_extension` row. */
                let extensionRefusals: readonly StoredObjectExtensionRefusal[] = [];
                /** [#32692] This row, held from the census until the hydration says whether its own package's slot took it. */
                let ownSlotCensus: any;
                try {
                    // Normalize DB type to singular (DB may store legacy plural forms)
                    const normalizedType = pluralToSingular(record.type);
                    if (host.isUnservedSealedOverlay(normalizedType, String(record.name))) {
                        // [#15206] A row under a datasource name the host
                        // defines in code is named once, by the
                        // datasource-admin boot restore's warning, which
                        // carries its own remedy — not here as well.
                        //
                        // [#37013] …nor the platform's own record: a package-less
                        // row whose body carries the platform's mark, which the
                        // metadata service keeps beside the shipping package's
                        // item in a slot of its own. It overlays nothing, so a
                        // line prescribing its deletion would name the wrong row.
                        // …nor a row its own package or an override serves: see
                        // `servedByItsPackage` above.
                        const recordName = String(record.name);
                        if (
                            !host.isHostCodeDatasource(normalizedType, recordName)
                            && !isPlatformRecordRow(record)
                            && !servedByItsPackage(record)
                        ) {
                            // [#32692] …unless the row is bound to an enabled holder of the
                            // name on a type whose rows take their package's overlay slot:
                            // that package's reads serve it once the hydration below
                            // registers it, so "no read serves them" would be false.
                            // Named only when the registry does not take it.
                            if (servedInOwnPackageSlot(host, normalizedType, recordName, record.package_id)) ownSlotCensus = record;
                            else sealedOverlays.push(record);
                        }
                        if (normalizedType === 'object') {
                            notServed(record);
                            continue;
                        }
                    }
                    if (mayNameRetiredField(normalizedType, record.metadata)) namingRetired.push(record);
                    // [ADR-0168 D4.7] A pair adjustment row whose body cannot be
                    // read is served closed, never refused and never dropped:
                    // its parse failure is read here, not thrown to the catch.
                    const pairAdjustment = isPairAdjustmentType(normalizedType);
                    let parseError: unknown;
                    let data: ReturnType<typeof host.convertStoredItem> | undefined;
                    try {
                        const body = typeof record.metadata === 'string'
                            ? JSON.parse(record.metadata)
                            : record.metadata;
                        // [#42314 item 2] A row no move touches: the batch's
                        // one-row result, served as the protocol's one-row read.
                        const alone = objectBatch.get(record);
                        data = alone?.alone
                            ? serveStoredItemConversion(host, String(record.type), body, alone)
                            : servedFromStoredBatch(objectBatch, record) ?? host.convertStoredItem(String(record.type), body);
                    } catch (e) {
                        if (!pairAdjustment) throw e;
                        parseError = e;
                    }
                    const unreadable = parseError !== undefined
                        ? `its body does not parse (${parseError instanceof Error ? parseError.message : String(parseError)})`
                        : normalizedType === OBJECT_EXTENSION_TYPE ? unreadableStoredObjectExtensionReason(data)
                            : normalizedType === POSITION_EXTENSION_TYPE ? unreadableStoredPositionExtensionReason(data)
                                : normalizedType === PERMISSION_EXTENSION_TYPE ? unreadableStoredPermissionExtensionReason(data)
                                    : undefined;
                    const registry = (host.engine as { registry?: ObjectExtensionRegistry & PositionExtensionRegistry & PermissionExtensionRegistry } | undefined)?.registry;
                    const servedClosed = unreadable === undefined ? undefined
                        : normalizedType === OBJECT_EXTENSION_TYPE
                            ? serveUnreadableStoredObjectExtension(registry, record.name, boundPackageOf(record.package_id), unreadable)
                            : normalizedType === POSITION_EXTENSION_TYPE
                                ? serveUnreadableStoredPositionExtension(registry, data, record.name, boundPackageOf(record.package_id), unreadable)
                                : serveUnreadableStoredPermissionExtension(registry, record.name, boundPackageOf(record.package_id), unreadable, unreadablePermissionExtensionNames(data));
                    if (servedClosed !== undefined) {
                        console.error(servedClosed.line);
                        notRead(record);
                        if (servedClosed.closed) {
                            invalid++;
                            loaded++;
                        } else {
                            errors++;
                            if (ownSlotCensus !== undefined) sealedOverlays.push(ownSlotCensus);
                        }
                        continue;
                    }
                    // A row this does not serve closed (an object extension of a
                    // package that is not a `.custom` one) takes the path it took
                    // before: the parse failure goes to the per-record catch.
                    if (parseError !== undefined) throw parseError;
                    // The stored seam yields no item of this row (ADR-0160 D7: a stored action
                    // row of the retired type): nothing is registered or served for it.
                    if (data === undefined) {
                        // [#32692] Nothing registers for this row, so a held census entry is named.
                        if (ownSlotCensus !== undefined) sealedOverlays.push(ownSlotCensus);
                        continue;
                    }
                    // [#39401] A stored extension row the current schema refuses
                    // (a `FieldSchema` narrowing landed after it was stored) is
                    // registered anyway (`registrableStoredObjectExtension`). Its
                    // refusals are read here and named ONCE, after the
                    // registration below: the `error` naming the upgrade entry
                    // when the registry took the row, the catch's not-registered
                    // line when it did not. The generic `warn` is not printed for it.
                    if (normalizedType === OBJECT_EXTENSION_TYPE) extensionRefusals = storedObjectExtensionRefusals(data);
                    if (extensionRefusals.length > 0) invalid++;
                    const verdict = extensionRefusals.length === 0 ? computeMetadataDiagnostics(normalizedType, data) : undefined;
                    if (verdict && !verdict.valid) {
                        invalid++;
                        // [#16319] ⭐ THE ONE CLASS THIS POLICY NO LONGER COVERS.
                        //
                        // MAINTAINER RULING 2026-09-10 (director seat batch #111
                        // item 2): a field whose `type` is absent or is not a
                        // `FieldType` member 「应该禁止加载」, so the row does NOT
                        // register and 「Registered anyway so it stays serveable and
                        // fixable」 would be a false receipt for it. `registerObject`
                        // below throws for exactly this class and the per-record
                        // catch prints the `error`-level line naming the object, the
                        // field, the reason and the remedy — one loud statement, not
                        // this reassuring one followed by a contradiction.
                        //
                        // ⛔ The question is asked through the DOOR's own predicate,
                        // never re-derived here: a boot log with its own opinion
                        // about what the registry admits is the same two-answers
                        // defect one layer up. And ⛔ the row is not skipped here
                        // either — the refusal stays the registry's single act, so
                        // ablating the door's check makes this row register again.
                        const willRefuseFieldType =
                            normalizedType === 'object' && findUndeclarableFieldType(data) !== null;
                        if (!willRefuseFieldType) {
                            const first = verdict.errors?.[0];
                            console.warn(
                                `[Protocol] [metadata_spec_invalid] stored ${normalizedType}/${record.name} fails the ` +
                                `current spec schema even after conversion` +
                                (first ? ` (${first.path || '<root>'}: ${first.message})` : '') +
                                `. Registered anyway so it stays serveable and fixable. ` +
                                storedSpecInvalidRemedy(normalizedType, record),
                            );
                        }
                    }
                    if (normalizedType === 'object') {
                        // Every row here came from `sys_metadata` — a TENANT-authored
                        // overlay, whatever package it is bound to. Say so (ADR-0010
                        // `_provenance: 'org'`), because the package id alone reads as
                        // code provenance: registering under the real `app.<slug>`
                        // made the registry's artifact lookup claim the row was
                        // code-shipped, and `saveMetaItem`'s overlay gate then refused
                        // the very next write with `not_overridable`. An app the user
                        // had just built became un-editable at the first kernel
                        // rebuild (cloud#970).
                        //
                        // The ownership key is the row's REAL package binding
                        // (#4636 PR2). These rows come off `engine.find`, so
                        // their columns are snake_case — `package_id`, never
                        // `packageId`, exactly as `getMetaItems` and the
                        // sibling branch below already read them. Reading the
                        // camelCase key made the expression `undefined ||
                        // 'sys_metadata'`, so every boot registered even a
                        // package-bound object under the sentinel and the
                        // sidebar's `getAllObjects(packageId)` filter lost it
                        // across a restart. `||` and not `??`, symmetric with
                        // the write path's `request.packageId || 'sys_metadata'`:
                        // an empty binding is "no package", and the sentinel
                        // marks exactly that one thing.
                        //
                        // [ADR-0029 D9.8] …and the KIND is chosen, not
                        // defaulted. Registering every row as `'own'` is what
                        // made this seam replay a destruction of the packaged
                        // definition on EVERY boot, silently and with a clean
                        // `{loaded:1,errors:0,invalid:0}` receipt (#6853 P6).
                        // [D9.9] A row bound to a package that does NOT own the
                        // object throws here on purpose: the per-record catch
                        // below counts it in `errors` with its reason, which is
                        // the boot-side half of the write-path refusal.
                        const layer = host.classifyObjectContribution(
                            String(record.name),
                            (record as { package_id?: string | null }).package_id,
                        );
                        if (layer.kind === 'mismatch') {
                            throw host.overlayPackageMismatchError(
                                String(record.name), layer.packageId, layer.ownerPackageId,
                                // [#23514] The row this hydrates is stored, and so is
                                // every other package's row the way out deletes.
                                {
                                    at: 'registry',
                                    storedPackages: layer.ownerPackageId === 'sys_metadata'
                                        ? (await host.packagelessAddress('object', String(record.name))).candidates
                                        : [],
                                },
                            );
                        }
                        host.engine.registry.registerObject(
                            { ...(data as Record<string, unknown>), _provenance: 'org' } as any,
                            layer.packageId,
                            undefined,
                            layer.kind,
                        );
                    } else {
                        // Same rule as the getMetaItems read-side hydration and
                        // the #4521 write-through — the ONE shared
                        // {@link hydrateOverlayIntoRegistry}: graft the
                        // artifact's protection envelope (ADR-0010 §3.3) with
                        // the artifact lookup scoped to the row's OWN package
                        // (ADR-0048 / #1828 / #4624). Pre-fix this branch kept
                        // a third inline copy that looked the artifact up
                        // UNSCOPED, so a name-colliding overlay grafted the
                        // first-registered package's `_lock`/`_packageId`/
                        // `_provenance` onto another package's row at boot.
                        // When artifacts load after this hydration the merge
                        // finds nothing and the row registers unchanged — same
                        // as before, scoped or not.
                        //
                        // [#6602] The org argument states what the WHERE
                        // clause above already selected for. It is a no-op
                        // today by construction — and that is the point: the
                        // rule this branch's comment states ("hydrate only
                        // env-wide rows") stops depending on a query filter
                        // staying correct, because the hydrator refuses an
                        // org-scoped row whatever selected it.
                        const hydrated = await host.hydrateOverlayIntoRegistry(
                            normalizedType,
                            data,
                            {
                                packageId: (record as { package_id?: string | null }).package_id ?? undefined,
                                // [ADR-0131 D6/D7] Filtered at the read: every row here is the environment's.
                                organizationId: null,
                            },
                        );
                        // [#20312] Reported AFTER the page has loaded, and only
                        // when it did: the report never decides whether the
                        // page loads — a page is refused at save and reported
                        // at load, never refused at load.
                        if (hydrated && normalizedType === 'page') {
                            host.reportPageRequiresAbsentAtLoad(String(record.name), data, sduiManifest);
                        }
                        // [#32692] A held census entry is named when the registry did not take the row.
                        if (ownSlotCensus !== undefined && !hydrated) {
                            sealedOverlays.push(ownSlotCensus);
                            ownSlotCensus = undefined;
                        }
                        // [#39401] Only now, once the registry took the row.
                        const extensionLine = hydrated
                            ? storedObjectExtensionInvalidLine(String(record.name), boundPackageOf(record.package_id), extensionRefusals)
                            : undefined;
                        if (extensionLine !== undefined) console.error(extensionLine);
                        // [ADR-0146 D3, ruling 7652307414 Q2] A registered row that
                        // extends a kernel object, stored before the doors refused
                        // it: served as it stands, and named once here.
                        const kernelLine = hydrated && normalizedType === OBJECT_EXTENSION_TYPE
                            ? storedKernelObjectExtensionLine(
                                String(record.name), boundPackageOf(record.package_id),
                                (host.engine as { registry?: ObjectExtensionRegistry } | undefined)?.registry,
                            )
                            : undefined;
                        if (kernelLine !== undefined) console.error(kernelLine);
                        // [#47834] The registry takes no extension without a package. No door
                        // stores such a row, so it is a damaged one, and its fields are missing.
                        if (!hydrated && normalizedType === OBJECT_EXTENSION_TYPE) {
                            notRead(record);
                            console.error(
                                `[Protocol] stored object_extension/${record.name} is NOT registered: its package_id is ` +
                                'empty, and an extension belongs to a package. The fields it adds are missing from the ' +
                                'object. Set package_id to the customization package it was saved in (<app id>.custom).',
                            );
                        }
                    }
                    loaded++;
                } catch (e) {
                    errors++;
                    notRead(record);
                    // [#32692] A held census entry whose row the hydration threw on is named after all.
                    if (ownSlotCensus !== undefined) sealedOverlays.push(ownSlotCensus);
                    if (pluralToSingular(record.type) === OBJECT_EXTENSION_TYPE) {
                        // [#39401] One line for an extension row the registry did
                        // not take, whichever door refused it: the object-shaped
                        // lines below would name the wrong consequence and route.
                        console.error(storedObjectExtensionNotRegisteredLine(
                            String(record.name), boundPackageOf(record.package_id), e, extensionRefusals, accessKeyServingPhrase(e),
                        ));
                    } else if (isObjectFieldTypeRefused(e)) {
                        // [#16319] `error`, not `warn` — the AGENTS.md
                        // "Degradation log levels" question answers YES here:
                        // after this line the system looks entirely normal
                        // (boot completes, every other object is served) while a
                        // row the operator can see in `sys_metadata` is simply
                        // not part of the runtime. It owes the two things an
                        // `error` owes, in this first line: the CONSEQUENCE —
                        // the object is absent, so its table is never created or
                        // updated and every API for it answers as unknown — and
                        // the FIX, which is the ruling's own precondition that
                        // the row stay reachable: it is still readable, still
                        // writable and still deletable through the metadata
                        // API's raw-row path (`GET`/`PUT`/`DELETE
                        // /api/v1/metadata/object/<name>`), because that path
                        // reads `sys_metadata` directly and never asks the
                        // registry whether the row registered.
                        console.error(
                            `[Protocol] [metadata_field_type_refused] stored ${record.type}/${record.name} is NOT ` +
                            `registered. ${e.message} Until the row is corrected this object is absent from the ` +
                            `runtime — its table is never created or updated, and every API for it answers as ` +
                            `unknown — while the boot completes and everything else looks healthy. The row itself ` +
                            `is untouched and still reachable: correct it in Studio or with ` +
                            `PUT /api/v1/metadata/object/${record.name}, or remove it with ` +
                            `DELETE /api/v1/metadata/object/${record.name}.`,
                        );
                    } else {
                        // The declared `code` is printed, not left to the prose.
                        // A LOG LINE has no envelope beside it — the `code`
                        // axis a caller reads does not exist here — so the one
                        // machine-readable token an operator can grep for has
                        // to be IN the line. Until the refusal messages stopped
                        // restating their own code, this line inherited the
                        // token by accident from the message it interpolates;
                        // now it names it deliberately, which is also what the
                        // sibling branch above already does.
                        const hydrateCode = (e as any)?.code;
                        console.warn(`[Protocol] Failed to hydrate ${record.type}/${record.name}: ${e instanceof Error ? e.message : String(e)}${typeof hydrateCode === 'string' && hydrateCode.length > 0 ? ` (code=${hydrateCode})` : ''}`);
                    }
                }
            }
            // [ADR-0131 D6] Say out loud which rows this load walked past: the
            // sealed overlays above. (A legacy organization-scoped row cannot
            // be here: since C7b the column is gone, and a database still
            // holding one is refused at boot until the v18 ceremony has run.)
            // [#45525] A caller that holds the report makes it once its boot has
            // registered every package, and the rows are judged again then.
            // [ADR-0146 D3] Beside one enabled holder, a row names that holder's pair.
            const report = () => host.reportSealedOverlayRows(sealedOverlays
                .filter((record) => !servedByItsPackage(record))
                .map((record) => ({ ...sealedOverlayRowOf(host, pluralToSingular(record.type), String(record.name)), beside: packagesStoringRowBeside(records, record) })));
            if (options.holdSealedOverlayReport !== true) report();
            else if (sealedOverlays.length > 0) sealedOverlayReport = report;
        } catch (e: unknown) {
            // #5841 — the ONE benign reason this whole read can fail is
            // `sys_metadata` not being provisioned yet: on a first boot, before
            // migrations execute, there genuinely are no overlay rows, so
            // `loaded: 0` IS the truth and a warning would be noise.
            //
            // Classification is by error TYPE through {@link isMissingTableError}
            // — the same predicate {@link rethrowUnlessMetadataStoreUnprovisioned}
            // asks a few thousand lines up, that `SysMetadataRepository` asks in
            // this package (#4867) and that `DatabaseLoader` asks in
            // `@objectstack/metadata` (#5108). This seam used to run its own
            // `/no such table/i` over `e.message`: a second, hand-copied
            // vocabulary of "which driver errors are benign", wrong in both
            // directions the moment the driver changes. Postgres phrases the very
            // same first boot as `relation "sys_metadata" does not exist` (and
            // sets SQLSTATE 42P01), so the regex mis-read a benign first boot as
            // an anomaly and printed a warning nobody could act on; conversely any
            // driver that says "no such table" for a different failure got read as
            // benign. One driver quirk, taught to the platform once.
            //
            // #5897 (was #5841 fact 2, closed here): every OTHER failure is a
            // read that did not happen, and it now SAYS so in the return value
            // instead of only in a console line. Before this, the shape could
            // not tell "the store had no overlay rows" from "the store could
            // not be read" — ADR-0110 D3's rule, on the boot side — so the one
            // consumer (`ObjectQLPlugin.restoreMetadataFromDb`) reported an
            // outage as `debug` "No persisted metadata found in database" and
            // the kernel went on to report ready.
            //
            // The two lines this branch and that consumer print are one event
            // at two altitudes, not a repetition: this one names the DRIVER
            // error (the detail an operator debugs with), the consumer's
            // `error` names what the outage COSTS and how to fix it. Keeping
            // the technical line here at `warn` is what lets the consumer's
            // line stay the single loud statement of consequence.
            if (!isMissingTableError(e, 'sys_metadata')) {
                storeUnavailable = true;
                console.warn(
                    `[Protocol] DB hydration skipped: ${e instanceof Error ? e.message : String(e)}`,
                );
            }
        }
        // What this load left out, and the report it holds back (absent when no row is a candidate).
        const leftOut = { notRead: notReadRows, unservedObjects, ...(sealedOverlayReport === undefined ? {} : { sealedOverlayReport }) };
        if (namingRetired.length === 0) return { loaded, errors, invalid, storeUnavailable, ...leftOut };
        // There only when a row's text names a field the platform no longer adds.
        // Answers the one line to log about the row rules, views and flows whose
        // object does not have the field, or `undefined` when every object does.
        // Judged when asked, not here: a package may still register its objects
        // later in this boot, and a verdict taken now would call them absent. It
        // reads the rows of this load from memory, never the store again.
        const retiredFieldNotice = (): string | undefined => retiredFieldBootLine(namingRetired.flatMap((record) =>
            storedRetiredFieldReferences(
                {
                    id: String(record.id ?? ''), type: pluralToSingular(record.type), name: String(record.name ?? ''),
                    organizationId: null, packageId: record.package_id ?? null, state: 'active',
                },
                record.metadata, host.engine.registry,
            )));
        return { loaded, errors, invalid, storeUnavailable, ...leftOut, retiredFieldNotice };
    }

    /** The body of `ObjectStackProtocolImplementation#findReferencesToMeta`; the method's docblock there is its contract. */
    static async findReferencesToMeta(host: Pick<ProtocolHost, 'getMetaItems'>, request: {
            type: string;
            name: string;
            caller?: unknown;
        }): Promise<{
            references: Array<{
                type: string;
                name: string;
                label?: string;
                path: string;
                kind: string;
            }>;
        }> {
        // [#9157] #4432 / #7894 — CANONICAL TYPE KEY. See {@link canonicalMetaType}
        // and the twin comments on {@link auditMetaItem} / {@link historyMetaItem}.
        // Third and last of the read verbs #9180 step ① routes.
        //
        // `findReferencesToMeta` serves `GET /api/v1/meta/:type/:name/references`
        // (`rest-route-ledger.ts:151`). ⚠️ What this fold buys HERE is narrower
        // than on the two verbs above, and the difference is stated rather than
        // implied because a future reader will otherwise assume symmetry:
        //
        //  • The REFUSAL is the whole wire-visible change #9157 made. `viewes`
        //    used to miss the lookup and answer 200 `{ references: [] }` — read by an
        //    operator as "nothing depends on this", immediately before the
        //    rename or delete this panel exists to gate (ADR-0110 D3). It is now
        //    400, naming `view` / `views`.
        //  • The manifest-ABSENT class changed NOTHING here at the time, and
        //    #9157 pinned that residue rather than implying it: every curated
        //    key was manifest-PRESENT, so `translations` folded to
        //    `translation` answered `{ references: [] }` exactly as
        //    `translations` had. [#9190] That residue is now CLOSED by
        //    derivation rather than by folding — `translation` has real
        //    reference sites (`doc.translations`, `book.groups[].translations`)
        //    because the walk reads the schemas that declare them. The spelling
        //    contract below is untouched; what changed is what the lookup finds.
        //
        // ⛔ Do not "improve" this by teaching the site index a plural key.
        // That is the spelling-tolerant lookup one layer down which
        // {@link canonicalMetaType} has rejected since #4432.
        request = canonicalizeMetaRequestType(request);
        // Canonical by construction from the fold above — NOT a second fold.
        const singularTarget = request.type;
        const targetName = request.name;

        // [#9327] REFUSE a target type whose addressing key no reference site
        // can hold. This is the TARGET-side sibling of #9190's
        // `unwalkableSourceTypes`, and it needed to be a sibling rather than a
        // widening: that set records a source shape that could not be READ,
        // while `field` reads perfectly, is walked as a source, and is named as
        // a target by twelve derived sites — every one of which holds a BARE
        // field name (`owner`) while this endpoint is addressed by the
        // composite key (`account.owner`). Disjoint vocabularies, so the answer
        // was `{ references: [] }` for every field, always, regardless of real
        // usage.
        //
        // ⚠️ Why this refuses on the wire instead of being recorded at build
        // time like its sibling. #9190 could move its discriminator OFF the
        // response because the gap it records is BOUNDED — some answers get
        // shorter. This gap is TOTAL: every answer for the type is empty, and
        // the admin "Used by" panel renders that, verbatim, as "Nothing in the
        // metadata graph points at this item. Safe to delete." A constant in a
        // build does not reach the operator standing in front of that sentence,
        // so recording it would leave the destructive clearance exactly where
        // #8896 and ADR-0110 D3 say it must not be.
        //
        // ⛔ NOT the response-shape discriminator #9190 fenced to the spec seat.
        // Nothing is added to the 200 body; this reuses the ADR-0112 nested
        // envelope and the SAME `501 NOT_IMPLEMENTED` code the sibling refusal
        // on this exact route already returns when the protocol cannot compute
        // the graph at all (#9326). One route, one dialect for "the question
        // was never asked".
        //
        // The message is prescriptive per ADR-0110 D3: it names the answerable
        // question, because a field's dependents ARE reachable — through the
        // object that owns it, which is where a field is authored and where the
        // reference graph has real edges.
        //
        // [#17584] ⛔ And the prescription comes FIRST, before the explanation
        // of why the question is unanswerable. That order is load-bearing, not
        // style. Since #16146 this refusal crosses the REST boundary through
        // `boundedDeclaredRefusalMessage`, which applies #5423's shared
        // `CLIENT_MESSAGE_MAX` (500) by TRUNCATING THE TAIL — and that helper's
        // own docblock declares the assumption it rests on: "These messages
        // front-load the main clause … and back-load attribution and issue
        // numbers, which belong in the log rather than the response."
        //
        // This sentence interpolates the object name twice (inside `targetName`
        // and again as `owner`) and the field name once, so it grows ~3
        // characters per character of name. Back-loaded, it broke that
        // assumption at reachable lengths: measured through the real route, a
        // 37/37 object/field pair composed 502 characters and was delivered as
        // `…/api/v1/meta/object/<obj>/referenc…` — the opener still readable and
        // the URL cut mid-path, which is an instruction that 404s if the
        // operator follows it. `crm_opportunity_line_item_snapshot_v2` is 37
        // characters, and nothing in `packages/spec` caps a metadata name at
        // all (commit 3a04b0125: the ceiling is the storing column's `maxLength`, and the
        // widest is `sys_metadata.name` at 255).
        //
        // Front-loaded, truncation costs the EXPLANATION instead — the half an
        // operator can still act without. ⛔ Do not reorder this back, and ⛔ do
        // not repair a future overflow by raising the bound or exempting this
        // door: the bound is the security floor under the refusal channel
        // (#5423) and the #16146 ruling put this door explicitly under it. The
        // invariant is pinned at the WIRE, where the bound actually applies, by
        // `rest-server-meta-references-refusal-envelope.test.ts` — and the
        // producer-side ORDER by `protocol.reference-target-unanswerable.test.ts`.
        //
        // ⛔ And it opens with NO bracketed tag — as no refusal this file raises
        // does any more. The lowercase `[item_locked]`-style openers this producer
        // once wrote were restatements of the throw's OWN declared `code`, so the
        // wire already carried the same token on the `code` axis; they are gone,
        // and `protocol.bracketed-refusal-opener-absence.test.ts` pins their
        // absence across the whole family. #12975 (2026-08-29) rules that `error` is HUMAN
        // LANGUAGE while `code` is the MACHINE TOKEN, and since #15685 this prose
        // reaches the operator VERBATIM — so an opener is the first thing they
        // read. What separates this refusal from the route's other 501 is the
        // sentence itself, not a tag. Its absence is pinned here too, by
        // `protocol.reference-target-unanswerable.test.ts`.
        if (REFERENCE_SITES.unanswerableTargetTypes.includes(singularTarget)) {
            const owner = targetName.includes('.') ? targetName.slice(0, targetName.indexOf('.')) : '<object>';
            const err = new Error(
                `Ask the owning object instead: GET /api/v1/meta/object/${owner}/references. `
                + `References to a '${singularTarget}' item cannot be computed, because `
                + `a '${singularTarget}' is addressed by the composite key '<object>.<field>' `
                + `(here '${targetName}'), while every metadata property that names a field holds the `
                + `BARE field name — so no reference site can ever match this key and an empty answer `
                + `would mean "not computable", not "nothing depends on it".`,
            );
            (err as any).code = 'NOT_IMPLEMENTED';
            (err as any).status = 501;
            // [#16146] The producer-side declaration ruled by decision batch #58
            // (2026-09-06, option C): `ApiErrorSchema.refusal` says "the 5xx I
            // declared is a deliberate REFUSAL whose `message` is authored for
            // the caller", so the boundary keeps that message instead of
            // withholding it as a fault. THIS is the throw the ruling names —
            // the sentence three lines up is prescriptive per ADR-0110 D3 and
            // reached the wire as "Internal server error" until a route-local
            // patch caught it one route down. Setting it here is what retires
            // that patch's refusal/fault opinion: the transport now reads what
            // the protocol DECLARED instead of matching this route's literals.
            //
            // ⛔ Platform and driver code never sets this on a fault, and no
            // rewrap in this file carries it — a refusal crossing the
            // overlay-delete rewraps is withheld as a fault, deliberately.
            (err as any).refusal = true;
            throw err;
        }

        const sites = REFERENCE_SITES.byTarget.get(singularTarget) ?? [];
        // [#23539] Sites that name the target in the HEAD of a composite record
        // key — a permission set's `fields`, keyed `<object>.<field>`, for target
        // `object` and nothing else. They live in their own map, never in
        // `byTarget`, because `duplicatePackage` reads `byTarget.get('object')` as
        // a flat set of object-naming property names (see
        // COMPOSITE_KEY_REFERENCE_SITES in `./reference-sites.ts`). Without them a
        // set whose only rule for an object was a field rule was missing here,
        // and the "Used by" panel could clear that object for deletion.
        const compositeSites = REFERENCE_SITES.compositeKeyByTarget.get(singularTarget) ?? [];
        // [#47900] `connector` is no declared type, so neither map above holds a
        // site for it and its answer was `[]` while a flow called it.
        const connectorSites = singularTarget === 'connector' ? CONNECTOR_REFERENCE_SITES : undefined;
        if (sites.length === 0 && compositeSites.length === 0 && !connectorSites) {
            return { references: [] };
        }

        // One read per source type, not one per site: several properties of the
        // same source type routinely name the same target, and the previous
        // shape re-read the store once per matcher row.
        const propertiesByFromType = new Map<string, Map<string, string>>();
        for (const site of sites) {
            let properties = propertiesByFromType.get(site.fromType);
            if (!properties) {
                properties = new Map<string, string>();
                propertiesByFromType.set(site.fromType, properties);
            }
            properties.set(site.property, site.target);
        }
        // Composite-key sites share that one read: property → separator, per
        // source type, and a source type they alone name still gets its matcher.
        const separatorsByFromType = new Map<string, Map<string, string>>();
        for (const site of compositeSites) {
            let separators = separatorsByFromType.get(site.fromType);
            if (!separators) {
                separators = new Map<string, string>();
                separatorsByFromType.set(site.fromType, separators);
            }
            separators.set(site.property, site.separator);
            if (!propertiesByFromType.has(site.fromType)) propertiesByFromType.set(site.fromType, new Map());
        }
        for (const fromType of connectorSites?.keys() ?? []) {
            if (!propertiesByFromType.has(fromType)) propertiesByFromType.set(fromType, new Map());
        }
        const matchers = [...propertiesByFromType].map(([fromType, properties]) => ({
            fromType,
            properties,
            separators: separatorsByFromType.get(fromType),
            connectorSite: connectorSites?.get(fromType),
        }));

        // The stored types this caller may not read (the `/meta` doors' own row,
        // `STORED_METADATA_TYPE_READ_CAPABILITIES`). An item of one still counts
        // as a use, so the answer is never empty for a target in use, but its
        // row names no item: `name` is empty and there is no label. An absent
        // caller holds nothing.
        const withheldTypes = new Set(storedMetadataTypesWithheldFrom(request.caller));

        const seen = new Set<string>(); // dedup key: `${fromType}|${itemName}|${path}`
        const out: Array<{ type: string; name: string; label?: string; path: string; kind: string }> = [];

        // Walk distinct source types in parallel.
        await Promise.all(
            matchers.map(async (matcher) => {
                // [#8896] NO `catch` here, deliberately — the discrimination
                // this seam owes already happened one layer down, and the
                // `catch { return; }` that used to sit here threw it away.
                //
                // `getMetaItems` classifies its own read failures through
                // {@link rethrowUnlessMetadataStoreUnprovisioned}: the one
                // benign reason (`sys_metadata` not provisioned yet) returns
                // normally with whatever the registry holds, and every other
                // failure becomes a 503 `SERVICE_UNAVAILABLE` carrying the
                // driver error as `cause` (#5532). A source type absent from
                // this deployment is not an error at all — `listItems` answers
                // `[]`. So the only thing the old `catch` could swallow was the
                // 503 raised on purpose immediately below it, and swallowing it
                // silently shrank `out[]`.
                //
                // That is the worst place in this file to shrink an accumulator
                // quietly: this answer drives "what would break if I delete
                // this", rendered as the admin UI's "Used by" panel before a
                // rename / delete / type-narrowing. An empty or short list is
                // read as "nothing depends on it — safe to remove", so a source
                // type whose read failed turned an unanswerable question into a
                // green light for a destructive action (ADR-0110 D3).
                //
                // `Promise.all` is what makes propagation right-shaped here: the
                // first rejection rejects the whole scan, so no half-scanned
                // `references` array can reach a caller. No new response field
                // and no new error code — the 503 the store read already raised
                // is what surfaces.
                const result = await host.getMetaItems({
                    type: matcher.fromType,
                });
                const withheld = withheldTypes.has(matcher.fromType);
                const items = (result?.items ?? []) as unknown[];
                for (const raw of items) {
                    if (!raw || typeof raw !== 'object') continue;
                    const sourceName = (raw as any).name as string | undefined;
                    if (!sourceName) continue;
                    // Don't list an item as a reference to itself unless the
                    // self-reference is meaningful (e.g. object→field path).
                    const isSelfReference = matcher.fromType === singularTarget && sourceName === targetName;
                    const hits = collectReferenceHits(raw, matcher.properties, targetName);
                    if (matcher.separators) hits.push(...collectCompositeKeyHeadHits(raw, matcher.separators, targetName));
                    if (matcher.connectorSite) hits.push(...collectConnectorReferenceHits(raw, matcher.connectorSite, targetName));
                    for (const { path, property } of hits) {
                        // An item naming ITSELF through a scalar property is
                        // the item, not a dependent. Collection-valued paths
                        // are kept, because an item that lists itself among
                        // many (an object's own field pointing back at it) is
                        // a real edge an admin needs to see before a delete.
                        if (isSelfReference && !path.includes('[]') && !path.includes('{}')) continue;
                        // One row per path for a withheld type, however many
                        // items hold it: the count is not told either.
                        const servedName = withheld ? '' : sourceName;
                        const key = `${matcher.fromType}|${servedName}|${path}`;
                        if (seen.has(key)) continue;
                        seen.add(key);
                        const label = withheld ? undefined : (raw as any).label as string | undefined;
                        // `kind` is a human label for the edge, derived from the
                        // property that produced it rather than hand-written per
                        // row — a curated label is the same maintenance debt as
                        // a curated path, one field over.
                        out.push({
                            type: matcher.fromType,
                            name: servedName,
                            ...(label ? { label } : {}),
                            path,
                            kind: `${matcher.fromType} ${property}`,
                        });
                    }
                }
            }),
        );

        // Stable sort: by type, then by name.
        out.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));

        return { references: out };
    }
}
