// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] THE PERMISSION-SET ADJUSTMENT DOOR — an administrator
 * changes cells of an installed app's permission set in place, without
 * cloning it:
 *
 *   PUT /security/permission-sets/:name/adjustment[?package=][&dryRun=true]
 *       body `{ permissionSet, confirmWidening?, note? }`
 *       (`PermissionSetAdjustmentRequestSchema`, `@objectstack/spec/security`)
 *
 * `permissionSet` is the set's adjustable content AS EDITED, WHOLE: the four
 * maps `objects`, `fields`, `systemPermissions`, `tabPermissions`. The door
 * reads the app's own set (the registry's shipped item, `getArtifactItem` —
 * never a served or translated read, never a client's difference), works out
 * the cells that differ (`derivePermissionSetAdjustment`, `@objectstack/core`)
 * and stores them as the set's `permission_extension` row in the app's paired
 * `.custom` package, stamped with `package` and `basedOn`. A cell equal to the
 * app's is dropped; content equal to the app's whole set deletes the row.
 * Restoring one cell, or every cell, is this same request with that cell (or
 * every cell) at the app's value.
 *
 * ## Refused, nothing written (ADR-0168 D3.3 rules 3–6, the ruling's floor)
 *
 *  - `400 VALIDATION_ERROR`: a cell the set's own shape check refuses once
 *    composed (read unticked while edit stays ticked: "untick edit as well"),
 *    an entry added for a platform object, a field key that is not
 *    `object.field`, content the edit leaves out that the app's set carries;
 *  - `400 VALIDATION_ERROR` (`reason: 'audience_floor'`): a set bound to the
 *    `everyone` or `guest` audience, or requested by name by a guest door
 *    (`isGuestDoorRequestedPermissionSet`), whose composed content carries a
 *    bit that audience may not hold (`describeAnchorForbiddenBits`);
 *  - `400 VALIDATION_ERROR`: a set no adjustment targets — a platform set, a
 *    set the environment or the customer authored (edited directly).
 *
 * ## Every other widening is confirmed, never refused
 *
 * A change that gives the holders more than the set grants now — sets held by
 * external members included — needs `confirmWidening: true`. Without it the
 * door answers `400 VALIDATION_FAILED` naming `confirmWidening`, with the
 * widened cells and the holder notes beside it (`widened`, `holders`), and
 * writes nothing. `?dryRun=true` answers what a save would do, a widening
 * included, and writes nothing.
 *
 * ## The write — through the item doors
 *
 * A row to store is saved as a draft of the pair and published with the
 * request's `note` and the caller as actor, so the version the publish
 * writes to `sys_metadata_history` carries both (`change_note`,
 * `recorded_by`); the item doors judge the row as they judge any save
 * (`permissionExtensionItemRefusal`). An emptied row is deleted through the
 * delete door. A pending draft of the row the door did not write is never
 * published over nor left behind a deletion: the request is refused `409`
 * until it is published or discarded.
 *
 * Every write is pinned (ADR-0008) to the row the difference was worked out
 * against: the pair's active row is read back and must carry the cells the
 * catalog composed, the draft save asserts no draft is pending
 * (`parentVersion: null`), and the publish names both the draft it wrote
 * (`draftVersion`) and the active row it replaces (`parentVersion`), as the
 * deletion names the row it removes. Another writer in between answers `409`
 * and nothing of this request stays: a publish that fails discards the
 * door's own draft, so the next request is not refused over it.
 *
 * ## The answer (save and dry run)
 *
 * `PermissionSetAdjustmentAnswerSchema`: the composed set, every cell with its
 * source, the widened cells, and the holders — the audiences it is bound to,
 * the positions external members hold it through, the delegated-admin scopes
 * that list it (`describePermissionSetHolders`).
 *
 * ## Authority
 *
 * The metadata door's own: `manage_metadata` (or `isSystem`), asked through
 * `metaWriteCapabilityVerdict` before anything is read, then the walled
 * catalog refusal. A delegated administrator does not operate it
 * (ADR-0168 D3): a delegated scope carries no `manage_metadata`.
 */

import {
    PermissionSetAdjustmentRequestSchema,
    describeAnchorForbiddenBits,
    type PermissionExtensionParsed,
    type PermissionSetAdjustmentAnswerParsed,
    type PermissionSetAdjustmentHoldersParsed,
} from '@objectstack/spec/security';
import { customizationPackageId } from '@objectstack/spec/kernel';
import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import {
    PERMISSION_EXTENSION_TYPE,
    adjustablePermissionSetOwner,
    derivePermissionSetAdjustment,
    describePermissionSetAdjustment,
    describePermissionSetHolders,
    securityCatalogReaderOf,
    type SecurityCatalogEntry,
} from '@objectstack/core';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { readPermissionSetPackageQuery, refusedNameAnswer, resolvePermissionSetAddress } from './catalog-activation.js';
import { catalogNotImplemented } from './own-door-bridge.js';
import { fieldsFromZodIssues, validationFailure } from '../validation-failure.js';
import { multiReplicaPairCreationRefusal, multiReplicaPackageChangeError } from '../multi-replica-package-refusal.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The door's first path segment under `/security`, shared with the clone door. */
export const PERMISSION_SET_ADJUSTMENT_SEGMENT = 'permission-sets';
/** The door's third path segment. */
export const PERMISSION_SET_ADJUSTMENT_ACTION = 'adjustment';

/**
 * [AGENTS route rule 5] The closed query set. **Measured**: `package` (the
 * exact qualifier, `readPermissionSetPackageQuery`) and `dryRun` — the door
 * and the helpers it calls read no other.
 */
export const PERMISSION_SET_ADJUSTMENT_QUERY_PARAMS: readonly string[] = Object.freeze(['package', 'dryRun']);

/** [#37811-style 501] The catalog key answered when no paired customization package can be ensured. */
const PAIR_UNSUPPORTED_KEY = 'permission_set_adjustment_pair_unsupported';

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Does this request belong to the door? Every `PUT` whose third segment is `adjustment` (the arm refuses a wrong depth). */
export function isPermissionSetAdjustmentWrite(parts: readonly string[], method: string): boolean {
    return method === 'PUT' && parts[0] === PERMISSION_SET_ADJUSTMENT_SEGMENT && parts[2] === PERMISSION_SET_ADJUSTMENT_ACTION;
}

/** `?dryRun=` — one `true` / `false`, or absent. */
function readDryRun(deps: DomainHandlerDeps, query: unknown): { dryRun: boolean; refusal?: HttpDispatcherResult } {
    const raw = isRecord(query) ? query.dryRun : undefined;
    if (raw === undefined) return { dryRun: false };
    const value = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
    if (value === true || value === 'true') return { dryRun: true };
    if (value === false || value === 'false') return { dryRun: false };
    return {
        dryRun: false,
        refusal: {
            handled: true,
            response: deps.error('`dryRun` is one value, `true` or `false`.', 400, { code: 'VALIDATION_ERROR' }),
        },
    };
}

/** The registry reads the door makes — ObjectQL's `SchemaRegistry` carries them. */
interface AdjustmentRegistry {
    getArtifactItem?(type: string, name: string, currentPackageId?: string): unknown;
    getPackage?(id: string): { manifest?: unknown } | undefined;
    listItems?(type: string): readonly unknown[];
}

/** The protocol members the write uses. */
interface AdjustmentProtocol {
    saveMetaItem?(request: AnyRecord): Promise<unknown>;
    publishMetaItem?(request: AnyRecord): Promise<unknown>;
    deleteMetaItem?(request: AnyRecord): Promise<unknown>;
    getMetaItem?(request: AnyRecord): Promise<unknown>;
    ensureCustomizationPackage?(request: { basePackageId: string }): Promise<{ packageId: string; created: boolean }>;
}

/** Who holds the set, in a sentence for the floor's refusal. */
function audienceOf(anchor: 'everyone' | 'guest', holders: PermissionSetAdjustmentHoldersParsed): string {
    if (anchor === 'everyone') return 'bound to everyone, the audience every signed-in member holds';
    return holders.anchors.includes('guest')
        ? 'bound to guest, the audience of anonymous visitors'
        : 'requested by name by a public form, which judges what anonymous visitors submit by it';
}

/** The changed cells, one short phrase each, for a sentence. */
function describeCells(cells: PermissionSetAdjustmentAnswerParsed['widened']): string {
    const shown = cells.slice(0, 8).map((c) => (c.cell ? `${c.target}.${c.cell}` : c.target));
    return shown.join(', ') + (cells.length > shown.length ? `, and ${cells.length - shown.length} more` : '');
}

/** JSON with every object's keys sorted: two spellings of the same cells compare equal. */
function canonicalJson(value: unknown): string {
    const sort = (v: unknown): unknown => Array.isArray(v)
        ? v.map(sort)
        : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
    return JSON.stringify(sort(value) ?? null);
}

/** Do two rows carry the same cells? (`null`: no row.) */
function sameCells(a: unknown, b: unknown): boolean {
    const cellsOf = (x: unknown) => {
        if (!isRecord(x)) return null;
        return canonicalJson([x.objects ?? null, x.fields ?? null, x.systemPermissions ?? null, x.tabPermissions ?? null]);
    };
    return cellsOf(a) === cellsOf(b);
}

const isNotFound = (err: any): boolean =>
    err?.status === 404 || err?.statusCode === 404 || err?.code === 'NO_DRAFT' || err?.code === 'RESOURCE_NOT_FOUND' || err?.code === 'NOT_FOUND';

/**
 * The pair's active row as stored: its body and its version token, the pin
 * the publish and the deletion name. `{ item: null, version: null }`: none.
 */
async function readActiveRow(protocol: AdjustmentProtocol, name: string, packageId: string): Promise<{ item: unknown; version: string | null }> {
    if (typeof protocol.getMetaItem !== 'function') return { item: null, version: null };
    try {
        const read = await protocol.getMetaItem({ type: PERMISSION_EXTENSION_TYPE, name, packageId }) as AnyRecord | null | undefined;
        const item = isRecord(read) ? read.item ?? null : null;
        return { item, version: item !== null && isRecord(read) && typeof read.version === 'string' ? read.version : null };
    } catch (err: any) {
        if (isNotFound(err)) return { item: null, version: null };
        throw err;
    }
}

/** The `409` of a row another writer changed after the door read it. */
function changedMeanwhile(deps: DomainHandlerDeps, name: string, pair: string): HttpDispatcherResult {
    return {
        handled: true,
        response: deps.error(
            `The adjustment of permission set '${name}' in '${pair}' changed after this request read it, so the difference `
            + 'was worked out against a row that is no longer stored. Read the set again and send the edit again. Nothing was saved.',
            409, { code: 'RESOURCE_CONFLICT' },
        ),
    };
}

/** A pending draft of the row is stored (`getMetaItem` with `state: 'draft'` answers one). */
async function pendingDraftExists(protocol: AdjustmentProtocol, name: string, packageId: string): Promise<boolean> {
    if (typeof protocol.getMetaItem !== 'function') return false;
    try {
        const read = await protocol.getMetaItem({ type: PERMISSION_EXTENSION_TYPE, name, packageId, state: 'draft' }) as AnyRecord | null | undefined;
        return isRecord(read) && read.item !== undefined && read.item !== null;
    } catch (err: any) {
        if (isNotFound(err)) return false;
        throw err;
    }
}

/** `PUT /security/permission-sets/:name/adjustment`. */
export async function handlePermissionSetAdjustmentWrite(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    body: unknown,
    context: HttpProtocolContext,
    query?: unknown,
): Promise<HttpDispatcherResult> {
    // ── authority, before anything is read ──────────────────────────────────
    const ec: any = context.executionContext;
    const verdict = metaWriteCapabilityVerdict({
        isSystem: ec?.isSystem === true,
        systemPermissions: ec?.systemPermissions,
        operation: 'save',
    });
    if (!verdict.allowed) return { handled: true, response: deps.error(verdict.message, 403) };
    const walled = walledCatalogWriteVerdict({
        type: PERMISSION_EXTENSION_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) return { handled: true, response: deps.error(walled.message, 403) };

    try {
        // ── shape: path, query, body ────────────────────────────────────────
        if (parts.length !== 3 || !parts[1]) {
            return { handled: true, response: deps.error('Path must be PUT /security/permission-sets/:name/adjustment', 400) };
        }
        const name = decodeURIComponent(parts[1]);
        const queryReading = readPermissionSetPackageQuery(deps, query, PERMISSION_SET_ADJUSTMENT_QUERY_PARAMS);
        if (queryReading.refusal) return queryReading.refusal;
        const dryRunReading = readDryRun(deps, query);
        if (dryRunReading.refusal) return dryRunReading.refusal;
        const dryRun = dryRunReading.dryRun;
        const parsedBody = PermissionSetAdjustmentRequestSchema.safeParse(body ?? {});
        if (!parsedBody.success) {
            throw validationFailure(
                'The body is { permissionSet: { objects?, fields?, systemPermissions?, tabPermissions? }, confirmWidening?, note? }: '
                + 'the set\'s adjustable content as edited, whole.',
                fieldsFromZodIssues(parsedBody.error.issues as any, body),
            );
        }
        const request = parsedBody.data;

        // ── the set, and the app that ships it ──────────────────────────────
        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const registry: AdjustmentRegistry | undefined = ql?.registry;
        const reader = ql ? securityCatalogReaderOf(ql) : undefined;
        if (!reader || !registry || typeof registry.getArtifactItem !== 'function') {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read permission set '${name}': no security catalog is bound to this deployment's data engine.`,
                    503, { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        let entry: SecurityCatalogEntry;
        try {
            const address = await resolvePermissionSetAddress(reader, name, queryReading.packageId);
            if (address.status === 'refused') return refusedNameAnswer(deps, address.refusal);
            if (address.status === 'not-found') {
                return { handled: true, response: deps.error(`Permission set '${name}' has no definition, so there is nothing to adjust.`, 404) };
            }
            entry = address.entry;
        } catch (err: any) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read the security catalog (${err?.message ?? String(err)}). Refusing rather than adjusting a set from a read that did not happen.`,
                    503, { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        const owner = adjustablePermissionSetOwner(registry, entry.packageId);
        const pairOf = owner === undefined ? undefined : customizationPackageId(owner);
        if (owner === undefined || pairOf === undefined || !pairOf.ok) {
            return {
                handled: true,
                response: deps.error(
                    `Permission set '${name}'${entry.packageId ? ` of '${entry.packageId}'` : ''} takes no adjustment: only a set an `
                    + 'installed app ships is adjusted in place. A platform set is the platform\'s, and a set authored in this '
                    + 'environment or in a customization package is edited directly. Nothing was saved.',
                    400, { code: 'VALIDATION_ERROR', reason: 'not_adjustable' },
                ),
            };
        }
        const pair = pairOf.value;
        const app = registry.getArtifactItem('permission', name, owner);
        if (!isRecord(app)) {
            return {
                handled: true,
                response: deps.error(`Cannot read the set '${name}' as '${owner}' ships it, so no difference can be worked out. Nothing was saved.`, 503, { code: 'SERVICE_UNAVAILABLE' }),
            };
        }

        // ── the difference, and what the request's fault refuses ────────────
        const derived = derivePermissionSetAdjustment({ name, app, inForce: entry.definition, edited: request.permissionSet });
        if (!derived.ok) {
            return {
                handled: true,
                response: deps.error(derived.refusal.message, 400, {
                    code: 'VALIDATION_ERROR', reason: derived.refusal.reason, path: derived.refusal.path,
                }),
            };
        }
        const derivation = derived.derivation;

        // ── who holds the set: the floor and the confirmation's notes ──────
        let holders: PermissionSetAdjustmentHoldersParsed;
        try {
            holders = await describePermissionSetHolders(ql, { packageId: owner, name }, {
                ...(typeof ec?.tenantId === 'string' && ec.tenantId !== '' ? { tenantId: ec.tenantId } : {}),
            });
        } catch (err: any) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read who holds permission set '${name}' (${err?.message ?? String(err)}), so its audience floor cannot be judged. Nothing was saved.`,
                    503, { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        if (!derivation.empty) {
            const tiers = new Set<'everyone' | 'guest'>(holders.anchors);
            if (holders.guestDoorRequested) tiers.add('guest');
            const declared = registry.listItems?.('capability') ?? [];
            for (const tier of ['everyone', 'guest'] as const) {
                if (!tiers.has(tier)) continue;
                const offending = describeAnchorForbiddenBits(
                    derivation.composed, tier, tier === 'everyone' ? { declaredCapabilities: declared as any } : undefined,
                );
                if (offending) {
                    return {
                        handled: true,
                        response: deps.error(
                            `Permission set '${name}' is ${audienceOf(tier, holders)}, and adjusted it would carry ${offending}, `
                            + `which that audience may not hold (ADR-0090 D5/D9). Nothing was saved. Leave that change out, or grant `
                            + 'it through a set held by a narrower audience.',
                            400, { code: 'VALIDATION_ERROR', reason: 'audience_floor', anchor: tier },
                        ),
                    };
                }
            }
        }

        // ── what a save does ────────────────────────────────────────────────
        const stored = entry.adjustment;
        const basedOn = (registry.getPackage?.(owner)?.manifest as { version?: unknown } | undefined)?.version;
        const row: PermissionExtensionParsed | null = derivation.empty ? null : {
            extend: name, package: owner,
            ...(typeof basedOn === 'string' && basedOn !== '' ? { basedOn } : {}),
            ...derivation.cells,
        } as PermissionExtensionParsed;
        const outcome: PermissionSetAdjustmentAnswerParsed['outcome'] = row === null
            ? (stored ? 'deleted' : 'unchanged')
            : (stored?.status === 'adjusted' && sameCells(stored.extension, row) ? 'unchanged' : 'saved');
        const confirmationRequired = derivation.widened.length > 0 && request.confirmWidening !== true;
        const summary = describePermissionSetAdjustment({
            definition: derivation.composed,
            adjustment: { status: 'adjusted', packageId: pair, extension: row ?? { extend: name, package: owner }, original: app },
        });
        const answer: PermissionSetAdjustmentAnswerParsed = {
            permissionSet: name,
            package: owner,
            customizationPackage: pair,
            dryRun,
            outcome,
            extension: row,
            composed: summary.composed ?? { objects: {} },
            cells: summary.cells,
            widened: derivation.widened,
            confirmationRequired,
            holders,
        };
        if (dryRun || outcome === 'unchanged') return { handled: true, response: deps.success(answer) };
        if (confirmationRequired) {
            return {
                handled: true,
                response: deps.error(
                    `This change gives the holders of permission set '${name}' more than they have now (${describeCells(derivation.widened)}). `
                    + 'Send the request again with `confirmWidening: true` to confirm. Nothing was saved.',
                    400,
                    {
                        code: 'VALIDATION_FAILED',
                        fields: [{ field: 'confirmWidening', code: 'required', message: 'a widening needs confirmation' }],
                        widened: derivation.widened,
                        holders,
                    },
                ),
            };
        }

        // ── the write, through the item doors ───────────────────────────────
        const protocol: AdjustmentProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
        if (typeof protocol?.saveMetaItem !== 'function' || typeof protocol.publishMetaItem !== 'function'
            || typeof protocol.deleteMetaItem !== 'function') {
            return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be saved.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
        }
        const actor = typeof ec?.userId === 'string' && ec.userId !== '' ? { actor: ec.userId as string } : {};
        const pairInstalled = registry.getPackage?.(pair) !== undefined;
        if (!pairInstalled && outcome !== 'deleted') {
            if (typeof protocol.ensureCustomizationPackage !== 'function') {
                return catalogNotImplemented(deps, context, PAIR_UNSUPPORTED_KEY, { name, packageId: owner });
            }
            const oneReplica = await multiReplicaPairCreationRefusal(deps, context, ql, owner, `Adjusting permission set '${name}'`);
            if (oneReplica) throw multiReplicaPackageChangeError(oneReplica);
            await protocol.ensureCustomizationPackage({ basePackageId: owner });
        } else if (await pendingDraftExists(protocol, name, pair)) {
            return {
                handled: true,
                response: deps.error(
                    `A pending draft of the adjustment of permission set '${name}' is stored in '${pair}', and this door does not `
                    + `publish a draft it did not write. Publish or discard it (\`/meta/${PERMISSION_EXTENSION_TYPE}/${name}?package=${pair}\`), `
                    + 'then send the request again. Nothing was saved.',
                    409, { code: 'RESOURCE_CONFLICT' },
                ),
            };
        }
        // The pin: the stored row is the one the difference was worked out against.
        const live = pairInstalled ? await readActiveRow(protocol, name, pair) : { item: null, version: null };
        if (stored?.status !== 'unreadable' && !sameCells(live.item, stored?.status === 'adjusted' ? stored.extension : null)) {
            return changedMeanwhile(deps, name, pair);
        }
        if (outcome === 'deleted') {
            await protocol.deleteMetaItem({
                type: PERMISSION_EXTENSION_TYPE, name, packageId: pair, ...(live.version !== null ? { parentVersion: live.version } : {}), ...actor,
            });
            return { handled: true, response: deps.success(answer) };
        }
        const note = request.note?.trim() || `Permission set '${name}' adjusted: ${describeCells(
            summary.cells.filter((c) => c.source !== 'app').map((c) => ({ kind: c.kind, target: c.target, ...(c.cell ? { cell: c.cell } : {}), from: undefined, to: c.value })),
        )}.`;
        const draft = await protocol.saveMetaItem({
            type: PERMISSION_EXTENSION_TYPE, name, item: row, packageId: pair, mode: 'draft', parentVersion: null, ...actor,
        }) as AnyRecord | null | undefined;
        const draftVersion = isRecord(draft) && typeof draft.version === 'string' ? draft.version : undefined;
        try {
            await protocol.publishMetaItem({
                type: PERMISSION_EXTENSION_TYPE, name, packageId: pair, message: note, parentVersion: live.version,
                ...(draftVersion !== undefined ? { draftVersion } : {}), ...actor,
            });
        } catch (err) {
            // The door's own draft does not outlive its failed publish (module doc).
            try {
                await protocol.deleteMetaItem({ type: PERMISSION_EXTENSION_TYPE, name, packageId: pair, state: 'draft', ...actor });
            } catch { /* the publish's failure is the answer */ }
            throw err;
        }
        return { handled: true, response: deps.success(answer) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
