// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 35] The environment-wide package uninstall verb, from
 * `ObjectStackProtocolImplementation`, moved out of `protocol.ts` whole:
 * `deletePackage` — its refusals, the row removal, the cleanups and the
 * registry withdrawal.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps each method — the published `dist/*.d.ts` lists its name,
 * docblock and declared signature — and its body is one literal of exactly
 * the {@link PackageUninstallHost} members it reads, plus a `.call`. The `engine`
 * field and the `getServicesRegistry` accessor are handed over as getters,
 * so each read reaches the class field as it stands at call time; each call
 * to another member is a closure, so it still reaches the class method.
 * Every caller keeps calling the class methods.
 *
 * The read-seam census follows both directions of this shape (its
 * `HOST_SPLIT` note in `scripts/check-durability-degradation-log-level.mjs`),
 * so the storage reads below are still counted as the seams they were.
 *
 * What the bodies read from elsewhere, they import from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { pluralToSingular } from '@objectstack/spec/shared';
import { isInstalledOrganizationCustomizationPackage, organizationCustomizationRefusalError } from '@objectstack/metadata-core';
import { declaredUserMessage, isMissingTableError } from '@objectstack/types';
import { customizationPackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import { asObjectDefaultVisibilityWrite } from './protocol-object-default-visibility-judge.js';
import { asPermissionSetAdjustmentWrite } from './protocol-permission-set-adjustment-judge.js';
import { asPositionAdjustmentWrite } from './protocol-position-adjustment-judge.js';
import { asOwnRowRemoval } from './protocol-environment-row-removal.js';
import { captureSharedSyncs } from './protocol-shared-sync-notice.js';
import { OBJECT_STORAGE_LEFT } from './protocol-storage-left-notice.js';
import { overlayMemberValue } from './migrations/overlay-index.js';
import type { UninstallGuard, DeletePackageRequest, DeletePackageResponse, ObjectStackProtocolImplementation, PackageUninstallRecord } from './protocol.js';
import { canonicalMetaType, captureUninstallDeclared, metadataReadFailureError, packagePersistFailureError, remainingRowsPhrase } from './protocol.js';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of
 * the members it reads. Each is typed AS the class member (an indexed access
 * on the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface PackageUninstallHost {
    readonly deleteMetaItem: ObjectStackProtocolImplementation['deleteMetaItem'];
    readonly engine: ObjectStackProtocolImplementation['engine'];
    /**
     * [#31186] The environment the protocol is bound to. The class field is
     * private, so it cannot be named by an indexed access; it is read for the
     * package's ledger row and nothing else.
     */
    readonly environmentId: string | undefined;
    readonly findEnvironmentRows: ObjectStackProtocolImplementation['findEnvironmentRows'];
    readonly getServicesRegistry: ObjectStackProtocolImplementation['getServicesRegistry'];
    readonly packagelessAddress: ObjectStackProtocolImplementation['packagelessAddress'];
    readonly runUninstallCleanups: ObjectStackProtocolImplementation['runUninstallCleanups'];
    readonly shouldDropStorage: ObjectStackProtocolImplementation['shouldDropStorage'];
    readonly uninstallGuards: ObjectStackProtocolImplementation['uninstallGuards'];
}

/** The body of `ObjectStackProtocolImplementation#deletePackage`; the method's docblock there is its contract. */
export async function deletePackage(this: Pick<PackageUninstallHost, 'deleteMetaItem' | 'engine' | 'environmentId' | 'findEnvironmentRows' | 'getServicesRegistry' | 'packagelessAddress' | 'runUninstallCleanups' | 'shouldDropStorage' | 'uninstallGuards'>, request: DeletePackageRequest): Promise<DeletePackageResponse> {
    // [ADR-0131 D6/D12] An uninstall is environment-wide by construction:
    // every `sys_metadata` row bound to the package, in this environment,
    // whatever organization a legacy row was stored under. The
    // `organizationId` / `allTenants` request keys that once chose between
    // one organization's rows and every organization's (#7780) name
    // nothing now, and retire: a request still carrying either is refused
    // whole, before anything is read, rather than read past — the caller
    // believes the key still scopes something. Who may uninstall is the
    // package door's operator gate, not a request key.
    for (const retired of ['organizationId', 'allTenants'] as const) {
        if (Object.prototype.hasOwnProperty.call(request, retired)) {
            const err = new Error(
                `Refusing to uninstall '${request.packageId}': the '${retired}' request key is retired. `
                + `An uninstall is environment-wide — it removes every row bound to the package in this `
                + `environment — so no organization scope is stated or confirmed. Retry without '${retired}'. `
                + `See docs/adr/0131-total-organization-ownership-no-null-organization-id.md.`
            );
            (err as any).code = 'INVALID_REQUEST';
            (err as any).status = 400;
            throw err;
        }
    }

    // [#46620] A package can be stored and not loaded: `POST /packages/publish`
    // writes the `sys_packages` row and leaves the running registry alone until
    // the next boot. The registry alone took such an id for "not a package", so
    // the verb deleted its row past the guards below and recorded nothing. So
    // the stored rows this uninstall turns on are read where the registry holds
    // none: the package's own, and its paired customization package's.
    const engineRegistry = (this.engine as any)?.registry;
    const packageStore = this.getServicesRegistry?.()?.get('package') as StoredPackages | undefined;
    const stored = await readUnloadedPackages(engineRegistry, packageStore, request.packageId);
    const packageRegistry = withUnloadedPackages(engineRegistry, stored);

    // [#31232] THE PRE-UNINSTALL GUARDS, ASKED BEFORE ANY METADATA IS READ OR
    // ANYTHING MOVED. A plugin that owns a verdict this package must not know
    // registers it as a guard (`registerUninstallGuard`); the runtime
    // registers its dependent-rule scan, so an uninstall that would withdraw
    // a field an active validation rule of another enabled package reads is
    // refused here for EVERY caller of this verb (a host's own uninstall
    // tool, install-local's pair-install undo, the unmanaged-import
    // rollback), not only at the package door that asks it first. This
    // package holds no copy of the rule.
    //
    // Each guard is asked in registration order and the first refusal is
    // thrown, spelled as the guard answered it (`code`, `status`, `message`):
    // nothing has been read or removed yet, so there is nothing to undo. A
    // guard's own throw propagates as is — an uninstall a guard could not
    // judge does not proceed. With no guard registered nothing is asked, and
    // the verb behaves exactly as it did before guards existed.
    await runUninstallGuards({ uninstallGuards: this.uninstallGuards, engine: { registry: packageRegistry } as any }, request);

    const where: Record<string, unknown> = { package_id: request.packageId };
    // [#8136] This read is the uninstall's FIRST database touch, and until
    // now it sat outside every `try` in this method — the per-item `catch`
    // below wraps only the `deleteMetaItem` loop. So a driver failure here
    // propagated whole, out of the protocol and onto the wire: measured as
    // `500 INTERNAL_ERROR / "SQLITE_ERROR: no such table: sys_metadata"`
    // from `DELETE /api/v1/packages/:id`, a physical table name shipped to
    // a client.
    //
    // Declared rather than swallowed: {@link metadataStoreUnavailableError}
    // is this file's EXISTING answer for "a `sys_metadata` read failed" —
    // 503 / `SERVICE_UNAVAILABLE`, a message that quotes nothing, and the
    // driver error carried on `cause` so the operator still gets it whole.
    // Reusing it rather than minting a second sentence for one condition is
    // the point; see its docblock for why the verdict is 503.
    //
    // ⛔ Deliberately NOT routed through {@link
    // rethrowUnlessMetadataStoreUnprovisioned}, which returns normally for
    // `isMissingTableError` and would license the caller to treat the
    // overlay as absent. On a READ that is right — there are genuinely no
    // rows. Here it would turn an unreachable store into `rows = []`, and
    // this method reports that as a completed uninstall that deleted
    // nothing. An outage answered as "there was nothing to remove" is the
    // ADR-0110 D3 confusion in its most damaging direction, on a
    // destructive verb. Every failure stays a failure; only the disclosure
    // changes.
    let rows: any[];
    try {
        // [#21911] The explicit system opt-in — see findServedOverlayRow.
        rows = (await this.findEnvironmentRows('sys_metadata', { where, context: { isSystem: true } })) as any[];
    } catch (e) {
        // [#12536] …through the classifier: a marked application refusal
        // is not a store fault. See {@link metadataReadFailureError}.
        throw metadataReadFailureError(e);
    }

    // [#21276] THE REGISTRY'S UNINSTALL REFUSAL, ASKED BEFORE THE STORE
    // DELETE. `SchemaRegistry` refuses an uninstall when another package
    // `extend`s an object this one owns (ADR-0029), and it decides that
    // before it mutates (#7970). Here that refusal used to be met only at
    // the registry withdrawal below, after the stored row, the metadata rows
    // and the tables were already gone. `assertPackageUninstallable` asks
    // the same predicate (the one copy `unregisterObjectsByPackage` itself
    // calls) without performing the uninstall, so the refusal is thrown
    // here, as is, with nothing removed. The HTTP door answers it through
    // its `catch` around this verb, with the refusal's own `409
    // RESOURCE_CONFLICT`: nothing changed.
    //
    // [#28408, ADR-0146 D3] The same question also refuses a base whose
    // paired customization package (`<base>.custom`) the registry holds,
    // naming the pair, in the same refusal; both causes ride on one throw.
    // It is asked here, before the store delete, for the same reason: a base
    // removed under its pair strands every customization the pair holds.
    //
    // The registry is reached the way the withdrawal below reaches it. A
    // registry that does not carry the method (an engine double, a host on
    // a registry without it) is not asked, and this verb behaves as it did
    // before the method existed: the refusal surfaces at the withdrawal.
    //
    // [#46620] Asked of the registry WITH the unloaded rows read above, so a
    // pair that is only stored refuses the base's uninstall as a loaded one does.
    if (typeof packageRegistry?.assertPackageUninstallable === 'function') {
        packageRegistry.assertPackageUninstallable(request.packageId);
    }

    // [#23473, ADR-0048] THE SHARED-OBJECT REFUSAL, ALSO ASKED BEFORE THE
    // STORE DELETE. A `sys_metadata` row is keyed by its package, so an
    // object this package holds can also be held by another package's row,
    // or by the package-less row, all served over the ONE table its name
    // maps to. The per-item delete below drops an object's table only with
    // its last stored row and otherwise refuses `409`
    // ({@link dropStorageRemainingRowsRefusal}). Met there, that refusal
    // came after the stored package row was gone, so it left the package
    // half-uninstalled: no `sys_packages` row, and its row of the shared
    // object still stored and served.
    //
    // So the same question is asked here, of the same rows, before anything
    // durable: for each active object row whose table this uninstall would
    // drop ({@link shouldDropStorage}), the per-item delete's own address
    // read ({@link packagelessAddress}, the type folded as that delete
    // folds it). An object this package holds there beside any other row
    // refuses the whole uninstall, with nothing removed, as step 3 does
    // for an extended object. ⛔ Not "uninstall and keep the shared table":
    // dropping the tables is this verb's declared default, and an
    // uninstall that quietly drops fewer than it says is an opt-in the
    // runtime does not honour.
    //
    // With `keepData: true` no table is dropped, so sharing decides
    // nothing and nothing is read. `RESOURCE_CONFLICT` / 409, no code
    // minted: the per-item refusal's code for the same rows (environment
    // state, not the request: the same uninstall is accepted once the other
    // rows, or this package's row, are gone). A failed read is this verb's
    // step-2 read failure ({@link metadataReadFailureError}), never "not
    // shared". The prescription first: a 4xx message can be truncated.
    if (request.keepData !== true) {
        const shared: string[] = [];
        const asked = new Set<string>();
        for (const row of rows) {
            if (row?.state === 'draft' || typeof row?.name !== 'string') continue;
            const canonical = canonicalMetaType(String(row.type));
            const type = pluralToSingular(canonical);
            if (!this.shouldDropStorage(type, row.name, true, 'active') || asked.has(row.name)) continue;
            asked.add(row.name);
            let at: { candidates: readonly string[]; unbound: boolean };
            try {
                at = await this.packagelessAddress(type, row.name, undefined, 'active');
            } catch (e) {
                throw metadataReadFailureError(e);
            }
            if (!at.candidates.includes(request.packageId)) continue;
            const others = at.candidates.filter((id) => id !== request.packageId);
            if (others.length === 0 && !at.unbound) continue;
            shared.push(`'${row.name}' (${remainingRowsPhrase(others, at.unbound, 'row')})`);
        }
        if (shared.length > 0) {
            const more = shared.length > 5 ? `; and ${shared.length - 5} more` : '';
            const err = new Error(
                `Uninstall package '${request.packageId}' with keepData (?keepData=true; keepData: true in `
                + 'process), which keeps all its object tables, or first delete, without dropStorage, its row '
                + 'or the other rows of each object below (DELETE /api/v1/meta/object/NAME?package=ID). '
                + "Nothing was removed: an uninstall drops an object's table only with the object's last row, and "
                + (shared.length === 1
                    ? 'an object of this package is'
                    : `${shared.length} objects of this package are`)
                + ` also held by other rows: ${shared.slice(0, 5).join('; ')}${more}.`,
            ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
            err.code = 'RESOURCE_CONFLICT';
            err.status = 409;
            throw err;
        }
    }

    // [#21276] THE STORE DELETE COMES FIRST, and its refusal is this verb's
    // refusal. Triage's ruling: refuse before withdrawing, not undo. Every
    // step above this one only reads; every step below it — the per-item
    // `sys_metadata` deletes and table teardown, the registry withdrawal,
    // the uninstall cleanups — runs only after the store has deleted the
    // package's row.
    //
    // #2532's reason for deleting the row at all still holds:
    // `PackageServicePlugin.start()` hydrates `sys_packages` back into the
    // registry at boot, so a row left behind brings the package back on the
    // next restart. This delete used to run AFTER the metadata deletes and
    // inside a `catch` that turned both of the service's failure channels
    // into a `console.warn` ("sys_packages cleanup skipped"): a returned
    // `{ success: false }` was never read, and a thrown failure was only
    // logged. So a refused delete answered success over a package whose
    // metadata, tables and grants were already gone, and the next boot
    // brought it back. Measured at `DELETE /api/v1/packages/:id` on SQLite,
    // with a trigger refusing the delete: 200, then 404 in the same process,
    // then 200 after a restart.
    //
    // Both channels (`PackageDeleteResult`, `service-package`) answer
    // through {@link packagePersistFailureError}, the error install and
    // edit throw for a refused store write (#21243): a declared 4xx leaves
    // as the producer answered it; anything else is a 500 that quotes
    // nothing, with the original on `cause`.
    //
    // ⛔ No undo: nothing durable has happened yet, so there is nothing to
    // put back. Without a `package` service there is no stored row to
    // delete (the install's in-memory-only path), and this step is skipped.
    if (typeof packageStore?.delete === 'function') {
        let refusal: { cause: unknown } | undefined;
        try {
            const out = await packageStore.delete(request.packageId);
            if (typeof out === 'object' && out !== null && (out as { success?: unknown }).success === false) {
                refusal = { cause: out };
            }
        } catch (cause) {
            refusal = { cause };
        }
        if (refusal) throw packagePersistFailureError(refusal.cause, request.packageId, 'delete');
    }

    const dropStorage = request.keepData !== true;
    // [ADR-0153 D3] Which pull jobs write the same records, as served before
    // the package's items go.
    const sharedSyncs = captureSharedSyncs(this.engine, 'package');
    // Delete drafts before active so an object's table is dropped once (on
    // the active delete), not pre-empted by a draft delete.
    // [#48252] And the package's datasources last: a table can only be dropped
    // while the datasource it is in is connected.
    const turn = (row: any): number => row.state === 'draft' ? 0 : pluralToSingular(canonicalMetaType(String(row.type))) === 'datasource' ? 2 : 1;
    const ordered = [...rows].sort((a, b) => turn(a) - turn(b));

    const deleted: Array<{ type: string; name: string; state: string }> = [];
    const failed: Array<{ type: string; name: string; error: string; code?: string }> = [];
    const tablesLeft: RuntimeAuthoringIssue[] = [];

    for (const row of ordered) {
        const state: 'active' | 'draft' = row.state === 'draft' ? 'draft' : 'active';
        // [#43339] The row's own member of a bundled type. The canonical one
        // is stored as null and named by omission; a type with no members
        // answers `undefined`, whatever its row's column holds.
        const member = overlayMemberValue(String(row.type), row.bundle_member);
        try {
            const removal = await this.deleteMetaItem(asOwnRowRemoval(withPairUninstallPass(request.packageId, {
                type: row.type,
                name: row.name,
                state,
                ...(member ? { member } : {}),
                // [#23165, ADR-0048] The package being uninstalled
                // owns this row, so the delete names it. Named no
                // package, the delete of a name a second package also
                // holds was a driver-order pick between the two rows
                // (and is now refused).
                // [#42323] …and removes that row alone ({@link asOwnRowRemoval}):
                // the environment's own row of an item it ships stays.
                packageId: request.packageId,
                ...(request.actor ? { actor: request.actor } : {}),
                ...(dropStorage ? { dropStorage: true, userTextLocales: request.userTextLocales } : {}),
                heldNameExemption: 'uninstall',
            })));
            // [#43339] A delete that found nothing to remove is not itself a
            // deletion: the receipt counts the row only when it is gone.
            if (removal?.reset === false && await isRowStillStored(this, row)) {
                reportRowLeftStored(request.packageId, row, state);
                continue;
            }
            deleted.push({ type: row.type, name: row.name, state });
            tablesLeft.push(...(removal?.advisories ?? []).filter(({ rule }) => rule === OBJECT_STORAGE_LEFT));
        } catch (e: any) {
            // [#8136] NO filter here, deliberately, and this comment is why
            // the absence is a decision rather than an oversight.
            //
            // This `try` wraps exactly one call, and every exit
            // `deleteMetaItem` has is now either a refusal it DECLARED
            // (its two-tier authorization block and `assertLockAllowsDelete`
            // — 4xx with a catalogued code) or one of its two re-wraps,
            // which withhold at the source via {@link
            // overlayDeleteFailureMessage}. Its one engine touch outside
            // its own `try`, `getEffectiveLock`, has been fail-closed
            // through `rethrowUnlessMetadataStoreUnprovisioned` since
            // #5706, so that arrives as the non-quoting 503 too.
            //
            // So `failed[].error` — which rides onto the
            // `PACKAGE_DELETE_PARTIAL` 400 inside `details`, out of reach
            // of any boundary's message withhold — is clean BECAUSE the
            // producer is, which is the whole shape of this fix. Adding a
            // second filter here would be consumer-side tolerance over a
            // producer that no longer needs it (Prime Directive #12), and
            // it would blank the per-item refusals that make a partial
            // uninstall actionable.
            // [#12536] …and the per-item path follows the SAME
            // classification the read seam now applies (maintainer ruling,
            // 2026-08-27): a marked application refusal is reported as one,
            // in the author's own words, rather than dissolving into a row
            // that reads like a store failure. `failed[]` had no channel
            // for the mark at all — `error` is the diagnostic sentence and
            // `code` is the closed vocabulary — so `userMessage` is the
            // member that carries it, absent (never `''`) when the item's
            // failure declared none, so nothing invents a marked refusal.
            const itemUserMessage = declaredUserMessage(e);
            failed.push({
                type: row.type,
                name: row.name,
                error: e?.message ?? 'delete failed',
                ...(e?.code ? { code: e.code } : {}),
                ...(itemUserMessage !== undefined ? { userMessage: itemUserMessage } : {}),
            });
        }
    }

    // [#2747] Unregister from the in-memory SchemaRegistry too, so the
    // running kernel stops serving the package without waiting for a
    // restart. [#21276] The HTTP door no longer unregisters before calling
    // this verb; it withdraws only after this verb has answered, and skips
    // that when this step already did it.
    //
    // [#21276] The registry's own refusal (ADR-0029 extenders) was asked
    // before the store delete, through `assertPackageUninstallable`, so it
    // does not arrive here. The `catch` stays as a safety net for a
    // registry that lacks that method, or a throw nothing asked ahead of
    // time: it is logged, not fatal, because the durable row is already
    // gone and the next boot is clean either way.
    //
    // [#31186] What the registry holds for this id, read before the withdrawal
    // below releases it: whether there was a package to uninstall, and its
    // version, for the package's own ledger row at the end of this verb.
    const installed = readInstalledPackage((this.engine as any)?.registry, request.packageId);
    // [ADR-0090 D5] What the package declared is captured first: the
    // withdrawal releases its names, and the cleanups below revoke the
    // grants that name them.
    const declared = captureUninstallDeclared((this.engine as any)?.registry, request.packageId, rows);
    try {
        (this.engine as any)?.registry?.uninstallPackage?.(request.packageId);
    } catch (e) {
        console.warn(
            `[protocol.deletePackage] registry unregistration skipped for '${request.packageId}': ${(e as Error)?.message}`,
        );
    }

    // [#2747] Data-plane cleanups registered by domain plugins (mirror of
    // the publish materializers): revoke what the package's metadata
    // granted — e.g. plugin-security revokes every grant naming a set the
    // package declared. Best-effort per cleanup;
    // outcomes ride on the response so a failed revocation (ghost grants —
    // a security condition) is visible to the caller, never silent.
    // [#21490] Through the registry's one runner, which install-local's
    // uninstall door calls too.
    const cleanups = await this.runUninstallCleanups({ ...request, ...(declared ? { declared } : {}) });

    // [#31186] The package's own ledger row, written once, here, after its
    // stored row is gone — through the one writer of that row
    // ({@link recordPackageUninstall}), which an uninstall door that cannot
    // delegate to this verb calls too (install-local's, #31283). A
    // refusal above threw before this line, so it writes none. An id the
    // registry did not hold, with no stored package row and no metadata bound
    // to it, was not a package, so it writes none either: the `DELETE` door
    // answers that `404`. [#46620] A package that was only stored is recorded
    // with its stored version.
    const unloaded = stored.get(request.packageId);
    const version = installed.version ?? unloaded?.version;
    if (installed.held || unloaded !== undefined || deleted.length > 0 || failed.length > 0) {
        await recordPackageUninstall(this, {
            packageId: request.packageId,
            ...(version ? { version } : {}),
            ...(request.actor ? { actor: request.actor } : {}),
            ...(request.keepData === true ? { keepData: true } : {}),
            itemsRemoved: deleted.length,
            itemsFailed: failed.length,
        });
    }

    const advisories = [...tablesLeft, ...sharedSyncs.notices(request.userTextLocales ?? []).map(({ issue }) => issue)];
    return {
        success: failed.length === 0 && deleted.length > 0,
        deletedCount: deleted.length,
        failedCount: failed.length,
        deleted,
        failed,
        cleanups,
        ...(advisories.length > 0 ? { advisories } : {}),
    };
}

/**
 * [#46620] The brand `@objectstack/service-package` puts on its refusal to read
 * through a driver that runs no SQL. Such a host never stored a package. Read
 * through the global symbol registry: that package is not a dependency of this one.
 */
const PACKAGE_SEAM_UNREADABLE = Symbol.for('objectstack.service-package.seam-unreadable');

/** [#46686] The key a stored row carries the reason under when this process's boot refused to load it; read the same way. */
const PACKAGE_LOAD_REFUSAL = Symbol.for('objectstack.service-package.load-refusal');

/** The `package` slot members the uninstall calls (`PackageService`, `@objectstack/service-package`). */
interface StoredPackages {
    get?(id: string): Promise<{ version?: unknown; manifest?: unknown; [PACKAGE_LOAD_REFUSAL]?: string } | null>;
    delete?(id: string): Promise<unknown>;
}

/** One stored package the running registry does not hold: a registry row as far as the uninstall refusals read one. */
interface UnloadedPackage {
    readonly manifest: unknown;
    readonly version?: string;
    /**
     * [#46686] The status the `/packages` doors serve it with: `installing`, it
     * waits for a restart, or `error`, the boot refused it. The uninstall
     * refusal's advice about a pair turns on which.
     */
    readonly status: 'installing' | 'error';
}

/**
 * [#46620] The stored rows of `packageId` and of its paired customization
 * package, each only where `registry` holds no package of that id. A failed read
 * refuses the uninstall ({@link metadataReadFailureError}): read as "not
 * stored", it would let the delete past a guard. Nothing is stored on a host
 * with no `package` service, with a table that was never created, or whose
 * driver runs no SQL ({@link PACKAGE_SEAM_UNREADABLE}).
 */
async function readUnloadedPackages(
    registry: { getPackage?(id: string): unknown } | undefined,
    store: StoredPackages | undefined,
    packageId: string,
): Promise<ReadonlyMap<string, UnloadedPackage>> {
    const unloaded = new Map<string, UnloadedPackage>();
    if (typeof registry?.getPackage !== 'function' || typeof store?.get !== 'function') return unloaded;
    const pair = customizationPackageId(packageId);
    for (const id of [packageId, ...(pair.ok ? [pair.value] : [])]) {
        if (registry.getPackage(id) !== undefined) continue;
        let row: Awaited<ReturnType<NonNullable<StoredPackages['get']>>>;
        try {
            row = await store.get(id);
        } catch (e) {
            if ((e as any)?.[PACKAGE_SEAM_UNREADABLE] === true || isMissingTableError(e, 'sys_packages')) return unloaded;
            throw metadataReadFailureError(e);
        }
        if (!row) continue;
        unloaded.set(id, {
            manifest: row.manifest,
            status: row[PACKAGE_LOAD_REFUSAL] === undefined ? 'installing' : 'error',
            ...(typeof row.version === 'string' && row.version !== '' ? { version: row.version } : {}),
        });
    }
    return unloaded;
}

/** `registry`, also answering `getPackage` for the packages in `unloaded`. The registry itself is not written. */
function withUnloadedPackages(registry: any, unloaded: ReadonlyMap<string, UnloadedPackage>): any {
    if (unloaded.size === 0) return registry;
    return Object.create(registry, {
        getPackage: { value: (id: string) => registry.getPackage(id) ?? unloaded.get(id) },
    });
}

/**
 * [#43339] Whether a row the uninstall read is still stored, asked only after
 * its item delete answered `reset: false`. Not every such answer leaves a row:
 * a `form` delete also removes the old-shape view row that carries the form
 * (ADR-0159 D5), and the walk then meets that row already gone. A failed read
 * is a failure of the item ({@link metadataReadFailureError}), never "gone".
 */
async function isRowStillStored(host: Pick<PackageUninstallHost, 'findEnvironmentRows'>, row: any): Promise<boolean> {
    try {
        const rows = await host.findEnvironmentRows('sys_metadata', { where: { id: row.id }, context: { isSystem: true } });
        return (rows ?? []).length > 0;
    } catch (e) {
        throw metadataReadFailureError(e);
    }
}

/**
 * [#43339] A row no item delete reaches: one stored under a non-canonical
 * spelling of its type, which every door folds before it looks. The receipt
 * neither lists nor counts it. It is not put in `failed` either: that fails
 * the whole uninstall, over a row no retry could remove. So it is said here.
 */
function reportRowLeftStored(packageId: string, row: any, state: 'active' | 'draft'): void {
    console.error(
        `[protocol.deletePackage] The uninstall of '${packageId}' left its ${state} row of ${row.type}/${row.name} stored `
        + `(sys_metadata id '${row.id}'): the metadata delete finds no row at that address, so the `
        + 'uninstall does not count it, and nothing else will report it. Remove the row from sys_metadata by its id.',
    );
}

/** The Setup door's pass of each Setup-only row type of a pair, by canonical singular type. */
const PAIR_ADJUSTMENT_PASSES: ReadonlyMap<string, <R extends object>(request: R) => R> = new Map([
    ['object_extension', asObjectDefaultVisibilityWrite],
    ['position_extension', asPositionAdjustmentWrite],
    ['permission_extension', asPermissionSetAdjustmentWrite],
]);

/**
 * [ADR-0168 R8, ADR-0146 D3, ADR-0070 D4] THE PAIR'S UNINSTALL REMOVES ITS
 * OWN ACCESS ADJUSTMENTS. Ruling A on the uninstall-of-a-pair decision card:
 * deleting an app's paired `.custom` package removes the access adjustments
 * Setup stored in it, in the one delete, and the app's values apply again.
 *
 * Three row types of the pair are Setup-only: the object extension, whose
 * `sharingModel` is the object's default visibility (ADR-0168 D3.1); the
 * position extension (D3.2); the permission extension (D3.3). Every generic
 * door refuses to remove such a row unless the request carries the Setup
 * door's pass (`protocol-*-judge.ts`). Without one, the uninstall, which runs
 * its item deletes after the package's stored row is gone, left those rows
 * stored and answered `PACKAGE_DELETE_PARTIAL`, and the next ensure of the
 * pair served them again.
 *
 * So the uninstall's item delete carries that type's pass, bound three ways:
 *
 *  - only when the package uninstalled is a pair (`<base>.custom`,
 *    `isCustomizationPackage`): no other package's uninstall carries one;
 *  - only on the item deletes of this verb, each naming that package
 *    (`packageId`) over a row read by that package id: the pass removes the
 *    pair's own rows and no other package's;
 *  - only for the type the pass belongs to: each judge reads its own pass,
 *    and no row of another type is passed.
 *
 * The generic item delete (`DELETE /meta/:type/:name`) still refuses each of
 * the three, to every caller: the pass is a module-private mark on this
 * request object, which no transport can send. Each removal leaves the delete
 * door's own trail, as a Setup restore's does: the history tombstone, here
 * with a note naming the uninstall, and the `sys_metadata_audit` row.
 */
export function withPairUninstallPass<T extends { type: string; name: string; packageId?: string | null }>(packageId: string, request: T): T & { message?: string } {
    if (!isCustomizationPackage(packageId) || request.packageId !== packageId) return request;
    const mark = PAIR_ADJUSTMENT_PASSES.get(pluralToSingular(canonicalMetaType(String(request.type))));
    if (mark === undefined) return request;
    return mark({ ...request, message: `Removed with the uninstall of package '${packageId}'.` });
}


/** The body of `ObjectStackProtocolImplementation#runUninstallGuards`; the method's docblock there is its contract. */
export async function runUninstallGuards(
    host: Pick<PackageUninstallHost, 'uninstallGuards' | 'engine'>,
    request: Parameters<UninstallGuard>[0],
): Promise<void> {
    // [#40333, ADR-0146 D3 merge question 21] The organization customization
    // package is never uninstalled. The verb's own refusal, ahead of every
    // registered guard, so each uninstall door that runs the guards — the
    // environment-wide `deletePackage` and the marketplace's local uninstall —
    // refuses it the same way, before anything is read or written.
    const registry = (host.engine as { registry?: { getPackage?: (id: string) => unknown } } | undefined)?.registry;
    if (isInstalledOrganizationCustomizationPackage(request.packageId, registry?.getPackage?.bind(registry))) {
        throw organizationCustomizationRefusalError('uninstall');
    }
    await askUninstallGuards(host.uninstallGuards, request);
}

/** The body of `ObjectStackProtocolImplementation#recordPackageUninstall`; the method's docblock there is its contract. */
export async function recordPackageUninstall(
    host: Pick<PackageUninstallHost, 'environmentId' | 'getServicesRegistry'>,
    record: PackageUninstallRecord,
): Promise<void> {
    await writePackageUninstallEvent(host.getServicesRegistry?.()?.get('audit'), {
        action: 'package_uninstall',
        packageId: record.packageId,
        ...(record.version ? { version: record.version } : {}),
        ...(host.environmentId ? { environmentId: host.environmentId } : {}),
        ...(record.actor ? { actor: record.actor } : {}),
        ...(record.keepData === true ? { keepData: true } : {}),
        itemsRemoved: record.itemsRemoved,
        itemsFailed: record.itemsFailed,
    });
}

/**
 * [#31232] Ask every registered pre-uninstall guard, in registration order,
 * and throw the first refusal one answers: an `Error` carrying the guard's
 * `message`, with its `code` and `status`. Asked by {@link deletePackage}
 * before it reads or moves anything; a guard's own throw propagates.
 */
async function askUninstallGuards(
    guards: PackageUninstallHost['uninstallGuards'],
    request: Parameters<UninstallGuard>[0],
): Promise<void> {
    for (const guard of guards.values()) {
        const refusal = await guard({
            packageId: request.packageId,
            ...(request.leaving ? { leaving: request.leaving } : {}),
            ...(request.actor ? { actor: request.actor } : {}),
        });
        if (!refusal) continue;
        throw Object.assign(new Error(refusal.message), { code: refusal.code, status: refusal.status });
    }
}

/**
 * [#31186] The event the uninstall verb hands the `audit` slot's
 * `recordPackageLifecycleEvent` — declared here, structurally, so this package
 * does not depend on `@objectstack/plugin-audit`, which owns the row shape
 * (`package-lifecycle-audit.ts` there).
 */
export interface PackageUninstallAuditEvent {
    action: 'package_uninstall';
    packageId: string;
    version?: string;
    environmentId?: string;
    actor?: string;
    keepData?: boolean;
    itemsRemoved: number;
    itemsFailed: number;
}

/** The `audit` slot member the verb calls. */
interface PackageLifecycleAuditSurface {
    recordPackageLifecycleEvent?(event: PackageUninstallAuditEvent): unknown;
}

/** Whether the registry holds `packageId`, and the version it holds. Never throws. */
function readInstalledPackage(registry: unknown, packageId: string): { held: boolean; version?: string } {
    try {
        const pkg = (registry as { getPackage?(id: string): unknown } | undefined)?.getPackage?.(packageId) as
            | { manifest?: { version?: unknown } }
            | undefined;
        if (pkg === undefined || pkg === null) return { held: false };
        const version = pkg.manifest?.version;
        return { held: true, ...(typeof version === 'string' && version !== '' ? { version } : {}) };
    } catch {
        // A registry that cannot answer is not asked again: the row is then
        // written only when stored items were removed, without a version.
        return { held: false };
    }
}

/**
 * Hand the event to the `audit` slot. A host with no audit plugin has no
 * ledger at all, so the call is skipped silently. The writer never throws; a
 * slot that does anyway is a foreign writer, and the uninstall it reports on
 * has already completed, so its failure is logged, never answered.
 */
async function writePackageUninstallEvent(audit: unknown, event: PackageUninstallAuditEvent): Promise<void> {
    const record = (audit as PackageLifecycleAuditSurface | undefined)?.recordPackageLifecycleEvent;
    if (typeof record !== 'function') return;
    try {
        await record.call(audit, event);
    } catch (e) {
        console.error(
            `[protocol.deletePackage] '${event.packageId}' was uninstalled, but the audit service refused its `
            + '`package_uninstall` row, so the compliance ledger does not record who uninstalled it: '
            + `${(e as Error)?.message ?? String(e)}`,
        );
    }
}
