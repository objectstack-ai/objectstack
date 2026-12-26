// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] THE PERMISSION-SET ADJUSTMENT DOOR — an administrator
 * changes cells of an installed app's permission set in place, without
 * cloning it:
 *
 *   PUT /security/permission-sets/:name/adjustment[?package=][&dryRun=true]
 *       body `{ permissionSet, confirmWidening?, note?, acknowledge? }`
 *       (`PermissionSetAdjustmentRequestSchema`, `@objectstack/spec/security`)
 *
 * `permissionSet` is the set's adjustable content AS EDITED, WHOLE: the four
 * maps `objects`, `fields`, `systemPermissions`, `tabPermissions`. The door
 * reads the app's own set (the registry's shipped item, `getArtifactItem` —
 * never a served or translated read, never a client's difference), works out
 * the cells that differ (`derivePermissionSetAdjustment`, `@objectstack/core`)
 * and stores them as the set's `permission_extension` row in the app's paired
 * `.custom` package, stamped with `package` and `basedOn`. A request that
 * changes some cell of the set in force keeps every stored cell it leaves
 * alone, equal to the app's value or not (`keepStoredCells`), and drops a
 * differing cell it sets to the app's value: that restores the one cell. An
 * entry the app's set does not carry stores the cells it takes for the set to
 * read as the edit; left out of the edit, it goes with its stored cells.
 * Content equal to the app's whole set deletes the row (restore all), and
 * content equal to the set in force, sent without `acknowledge`, drops the
 * stored cells equal to the app's value that the set reads the same without
 * (clean-up). On an entry the app's set carries, no request names a single
 * stored cell that equals the app's value.
 *
 * `acknowledge: true` is 「保持我的设置」 after an app upgrade (#41804, ruling
 * 7910347415): `permissionSet` is the set as it is in force, no cell changes,
 * and the stored row is written again as it is (a cell that now equals the
 * app's value included) only to re-stamp `basedOn` with the app's current
 * version (`unchanged` when it already holds it). Content that differs
 * from the set in force, or a set with no readable adjustment, is refused
 * `400 VALIDATION_FAILED` naming `acknowledge`.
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
 *  - `404`: no set of the name — except the clearing request (content that
 *    grants nothing) on a name a pair still stores a row under: the orphan an
 *    app's upgrade left behind (the upgrade notices' 清理, #41804) is deleted
 *    as 全部恢复 deletes a row, and the answer says `deleted`;
 *  - `400 VALIDATION_ERROR`: a set no adjustment targets — a platform set, a
 *    set the environment or the customer authored (edited directly);
 *  - `400 VALIDATION_ERROR` (`reason: 'hierarchy_scope_unenforced'`): a cell
 *    the request changes to a hierarchy depth (`readScope` / `writeScope` of
 *    `unit`, `unit_and_below`, `own_and_reports`, ADR-0057 D1) on a runtime
 *    that cannot enforce one — the protocol's `hierarchyResolverMounted()`
 *    does not answer `true`, so discovery's `capabilities.hierarchyScopes`
 *    reads `false` (ADR-0168 R12). The sentence is the publish gate's
 *    (`hierarchyScopeUnenforcedSentence`), on a save and a dry run alike.
 *    Only the derived difference is judged: a depth the app's own set ships
 *    and the request leaves as it is is not in it (a stored cell equal to it
 *    may be kept in the row), so it is not refused, and restoring every cell is never refused;
 *  - `400 VALIDATION_FAILED`: a row that leaves the set above the agent
 *    ceiling while an AI service account holds it (ADR-0151 D3), with one
 *    `fields` entry per breaching item and a `userMessage` in the caller's
 *    language. The judge is the type's authoring gate (plugin-security's),
 *    asked through the protocol's `judgePermissionSetAdjustment`, which
 *    writes nothing, before the confirmation and before the pair, on a save
 *    and a dry run alike, so the save's own asking of it never meets a body
 *    it refuses here. Only a row the request would store is judged: an
 *    unchanged one and restoring every cell are never refused;
 *  - `503 SERVICE_UNAVAILABLE`: a protocol without
 *    `judgePermissionSetAdjustment`. The door looks for the member before it
 *    asks, so the write is never asked in its place.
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
 * ## The write — the protocol's one write of the row, through the item doors
 *
 * The door calls the protocol's `writePermissionSetAdjustment`
 * (`@objectstack/metadata-protocol`), the only write of the row the generic
 * item doors let through: any other save, publish, restore, delete or commit
 * revert of a changed row is refused there and pointed here (ADR-0168 D3.3).
 * A row to store is saved `active` in one write carrying the request's
 * `note` and the caller as actor, so the one version the save writes to
 * `sys_metadata_history` carries both (`change_note`, `recorded_by`); the
 * item doors judge the row as they judge any save
 * (`permissionExtensionItemRefusal`), and the door asks that gate and the
 * type's authoring gate first, before it ensures the app's pair, so a refused
 * first adjustment installs no pair either. An emptied row (restoring every cell)
 * is deleted through the delete door, and the deletion's history row carries
 * the note too: the request's, or a sentence saying the set is the app's
 * again. A pending draft of the row the door did not write is not left
 * beside the door's write: the request is refused `409` until it is
 * discarded (a generic publish of it is refused unless it changes nothing).
 * The one exception is a race: a draft stored between the door's
 * pending-draft check and its write stays pending, since an active save does
 * not touch a draft. A generic door stores only a draft equal to the
 * then-published row, so once the door's write lands that draft differs from
 * the published row: its generic publish is refused by the Setup-only judge,
 * and the next Setup save answers `409` until it is discarded.
 *
 * Every write is pinned (ADR-0008) to the row the difference was worked out
 * against: the pair's active row is read back and must carry the cells the
 * catalog composed, and the save names the active row it replaces
 * (`parentVersion`; `null` when there is none), as the deletion names the
 * row it removes. Another writer in between answers `409` and nothing of
 * this request is written.
 *
 * ## The answer (save and dry run)
 *
 * `PermissionSetAdjustmentAnswerSchema`: the composed set, every cell with its
 * source, the widened cells, and the holders — the audiences it is bound to,
 * the positions external members hold it through, the delegated-admin scopes
 * that list it (`describePermissionSetHolders`). A save also answers the
 * write's `advisories` when it has any: the approval flows, of any package,
 * whose person may no longer make a step's write. A dry run judges no flow.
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
    findHierarchyScopeGrants,
    type PermissionExtensionParsed,
    type PermissionSetAdjustmentAnswerParsed,
    type PermissionSetAdjustmentHoldersParsed,
} from '@objectstack/spec/security';
import { customizationBasePackageId, customizationPackageId } from '@objectstack/spec/kernel';
import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import {
    HIERARCHY_SCOPE_CAPABILITY_REQUIRED, hierarchyScopeUnenforcedSentence, isWritablePackage, permissionExtensionItemRefusal,
} from '@objectstack/metadata-protocol';
import {
    PERMISSION_EXTENSION_TYPE,
    adjustablePermissionSetOwner,
    derivePermissionSetAdjustment,
    describePermissionSetAdjustment,
    describePermissionSetHolders,
    keepStoredCells,
    securityCatalogReaderOf,
    userTextLocalesOf,
    type SecurityCatalogEntry,
} from '@objectstack/core';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { readPermissionSetPackageQuery, refusedNameAnswer, resolvePermissionSetAddress } from './catalog-activation.js';
import { catalogNotImplemented } from './own-door-bridge.js';
import { decodePathSegment } from '../path-segment.js';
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
    /** The one write of the row (`protocol-permission-set-adjustment-write.ts`, `@objectstack/metadata-protocol`). */
    writePermissionSetAdjustment?(request: {
        name: string; packageId: string; item: AnyRecord | null; parentVersion: string | null; note?: string; actor?: string;
        userTextLocales?: readonly string[];
    }): Promise<{ advisories?: PermissionSetAdjustmentAnswerParsed['advisories'] } | undefined>;
    /** The row judged as that write would judge it, nothing written: throws the refusal, answers nothing when it is admitted. */
    judgePermissionSetAdjustment?(request: {
        name: string; packageId: string; item: AnyRecord; userTextLocales?: readonly string[];
    }): Promise<void>;
    getMetaItem?(request: AnyRecord): Promise<unknown>;
    ensureCustomizationPackage?(request: { basePackageId: string }): Promise<{ packageId: string; created: boolean }>;
    /** Is a hierarchy resolver mounted? The publish gate's predicate, which discovery's `hierarchyScopes` reads too. */
    hierarchyResolverMounted?(): boolean | undefined;
}

/**
 * [ADR-0057 D1, ADR-0168 R12] The refusal of a changed hierarchy depth on a
 * runtime that cannot enforce one, or `undefined` when nothing refuses.
 * `cells` is the derived difference's object cells, before any stored cell is
 * kept beside them: a scope cell is
 * there only when it differs from the app's, so a depth the app ships and the
 * request leaves untouched is never judged. Enforced only when the protocol
 * answers `true`: no protocol, or a predicate that cannot answer, refuses —
 * the reading discovery gives the same runtime (`hierarchyScopes: false`).
 * The protocol is resolved only when a changed cell names a depth, so a
 * request without one asks nothing more than it did.
 */
async function hierarchyScopeRefusal(
    deps: DomainHandlerDeps,
    name: string,
    cells: Record<string, unknown> | undefined,
    resolveProtocol: () => Promise<AdjustmentProtocol | undefined>,
): Promise<HttpDispatcherResult | undefined> {
    const grants = findHierarchyScopeGrants([{ name, objects: cells ?? {} }]);
    if (grants.length === 0) return undefined;
    const protocol = await resolveProtocol();
    if (protocol?.hierarchyResolverMounted?.() === true) return undefined;
    const first = grants[0]!;
    const sentences = grants.map((g) => hierarchyScopeUnenforcedSentence(g.finding)).join(' ');
    return {
        handled: true,
        response: deps.error(
            `${sentences} Set ${grants.length === 1 ? `${first.key} on '${first.object}'` : 'each of these cells'} to 'own' or 'org', `
            + 'or adjust this set on a runtime that mounts the enterprise hierarchy resolver (`hierarchy-security`). Nothing was saved.',
            400,
            {
                code: 'VALIDATION_ERROR',
                reason: 'hierarchy_scope_unenforced',
                rule: HIERARCHY_SCOPE_CAPABILITY_REQUIRED,
                path: `objects.${first.object}.${first.key}`,
            },
        ),
    };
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
/** A set's four adjustable maps, as the request's `permissionSet` carries them. */
function adjustableContentOf(definition: unknown): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!isRecord(definition)) return out;
    for (const key of ['objects', 'fields', 'systemPermissions', 'tabPermissions'] as const) {
        if (definition[key] !== undefined) out[key] = definition[key];
    }
    return out;
}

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

/** Content that grants nothing: the app's content of a set the app no longer ships. */
function grantsNothing(content: { objects?: unknown; fields?: unknown; systemPermissions?: unknown; tabPermissions?: unknown }): boolean {
    const none = (v: unknown) => v === undefined || (Array.isArray(v) ? v.length === 0 : isRecord(v) && Object.keys(v).length === 0);
    return none(content.objects) && none(content.fields) && none(content.systemPermissions) && none(content.tabPermissions);
}

/**
 * [#41804] The clearing request on a set no installed app ships any more:
 * the `permission_extension` row a pair still stores under the name (an
 * orphan the upgrade notices list) is deleted through the protocol's one
 * write of the row, with the note and the actor. `?package=` names the app
 * whose pair holds it when more than one does. `undefined` when no pair
 * stores one (the caller answers its `404`).
 */
async function clearOrphanRow(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    registry: AdjustmentRegistry,
    name: string,
    packageId: string | undefined,
    dryRun: boolean,
    requestNote: string,
): Promise<HttpDispatcherResult | undefined> {
    const pairs = [...new Set(
        (registry.listItems?.(PERMISSION_EXTENSION_TYPE) ?? [])
            .filter((item): item is AnyRecord => isRecord(item) && item.name === name && typeof item._packageId === 'string')
            .map((item) => item._packageId as string)
            .filter((pkg) => {
                const base = customizationBasePackageId(pkg);
                return base !== null && (packageId === undefined || base === packageId);
            }),
    )];
    if (pairs.length === 0) return undefined;
    if (pairs.length > 1) {
        return {
            handled: true,
            response: deps.error(
                `Permission set '${name}' is no longer shipped, and its adjustment is stored in more than one package (${pairs.join(', ')}). `
                + 'Name the app with `?package=`. Nothing was removed.',
                409, { code: 'RESOURCE_CONFLICT', reason: 'ambiguous_orphan' },
            ),
        };
    }
    const pair = pairs[0]!;
    const owner = customizationBasePackageId(pair) as string;
    const protocol: AdjustmentProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
    if (typeof protocol?.writePermissionSetAdjustment !== 'function') {
        return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be removed.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
    }
    const live = await readActiveRow(protocol, name, pair);
    const answer: PermissionSetAdjustmentAnswerParsed = {
        permissionSet: name, package: owner, customizationPackage: pair, dryRun,
        outcome: live.item === null ? 'unchanged' : 'deleted',
        extension: null, composed: { objects: {} }, cells: [], widened: [], confirmationRequired: false,
        holders: { anchors: [], guestDoorRequested: false, externalMembers: null, delegatedAdmins: { assignable: false, scopes: [] } },
    } as PermissionSetAdjustmentAnswerParsed;
    if (dryRun || live.item === null) return { handled: true, response: deps.success(answer) };
    const ec: any = context.executionContext;
    const actorId = typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId as string : undefined;
    const written = await protocol.writePermissionSetAdjustment({
        name, packageId: pair, item: null, parentVersion: live.version,
        note: requestNote || `Adjustment of permission set '${name}' removed: the app no longer ships the set.`,
        ...(actorId !== undefined ? { actor: actorId } : {}),
        userTextLocales: userTextLocalesOf(ec),
    });
    return { handled: true, response: deps.success({ ...answer, ...(written?.advisories ? { advisories: written.advisories } : {}) }) };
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
        const name = decodePathSegment(parts[1], 'permission set name');
        const queryReading = readPermissionSetPackageQuery(deps, query, PERMISSION_SET_ADJUSTMENT_QUERY_PARAMS);
        if (queryReading.refusal) return queryReading.refusal;
        const dryRunReading = readDryRun(deps, query);
        if (dryRunReading.refusal) return dryRunReading.refusal;
        const dryRun = dryRunReading.dryRun;
        const parsedBody = PermissionSetAdjustmentRequestSchema.safeParse(body ?? {});
        if (!parsedBody.success) {
            throw validationFailure(
                'The body is { permissionSet: { objects?, fields?, systemPermissions?, tabPermissions? }, confirmWidening?, note?, acknowledge? }: '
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
                // [#41804] An adjustment left behind by an app that no longer ships
                // the set (an orphan): the clearing request removes it, nothing else.
                const orphan = grantsNothing(request.permissionSet)
                    ? await clearOrphanRow(deps, context, registry, name, queryReading.packageId, dryRun, request.note?.trim() ?? '')
                    : undefined;
                if (orphan) return orphan;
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
        const notAdjustable = (): HttpDispatcherResult => ({
            handled: true,
            response: deps.error(
                `Permission set '${name}'${entry.packageId ? ` of '${entry.packageId}'` : ''} takes no adjustment: only a set an `
                + 'installed app ships is adjusted in place. A platform set is the platform\'s, and a set authored in this '
                + 'environment or in a customization package is edited directly. Nothing was saved.',
                400, { code: 'VALIDATION_ERROR', reason: 'not_adjustable' },
            ),
        });
        if (owner === undefined || pairOf === undefined || !pairOf.ok) return notAdjustable();
        const pair = pairOf.value;
        const app = registry.getArtifactItem('permission', name, owner);
        if (!isRecord(app)) {
            // A set authored in the organization's own package ships in no app:
            // its package is writable (ADR-0070 D2), so nothing failed to read.
            if (isWritablePackage(ql, owner)) return notAdjustable();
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
        // The stored cells the request leaves alone stay in the row, a cell equal
        // to the app's value included (ADR-0168 D2). 「保持」 writes the stored row
        // again as it is, and compares the content sent as derived.
        const storedRow = entry.adjustment?.status === 'adjusted' && isRecord(entry.adjustment.extension) ? entry.adjustment.extension : undefined;
        const derivation = storedRow !== undefined && request.acknowledge !== true
            ? keepStoredCells({ app, inForce: entry.definition, edited: request.permissionSet, stored: storedRow, derivation: derived.derivation })
            : derived.derivation;

        // ── a hierarchy depth this runtime cannot enforce (save and dry run) ─
        // Judged on what the request derives: a kept depth is the app's own.
        const unenforced = await hierarchyScopeRefusal(deps, name, derived.derivation.cells.objects,
            () => deps.resolveServiceOrLoud(context, 'protocol'));
        if (unenforced) return unenforced;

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
        const derivedRow: PermissionExtensionParsed | null = derivation.empty ? null : {
            extend: name, package: owner,
            ...(typeof basedOn === 'string' && basedOn !== '' ? { basedOn } : {}),
            ...derivation.cells,
        } as PermissionExtensionParsed;
        // [ruling 7910347415] 「保持」: the set as it is in force, kept. No cell
        // changes: the content sent must work out to the same difference as the
        // set in force does (a stored cell now equal to the app's drops out of
        // both), and the stored row is written again as it is, cells equal to
        // the app's included, only to re-stamp `basedOn`.
        const keeps = request.acknowledge === true;
        let row = derivedRow;
        if (keeps) {
            const kept = stored?.status === 'adjusted' && isRecord(stored.extension) ? stored.extension : null;
            const inForce = kept ? derivePermissionSetAdjustment({
                name, app, inForce: entry.definition, edited: adjustableContentOf(entry.definition) as Parameters<typeof derivePermissionSetAdjustment>[0]['edited'],
            }) : null;
            if (!kept || !inForce?.ok || !sameCells(inForce.derivation.cells, derivation.cells)) {
                throw validationFailure(
                    `\`acknowledge: true\` keeps the adjustment of permission set '${name}' as it is in force, so \`permissionSet\` must be `
                    + 'the set as it is in force, and the set must carry a readable adjustment. Nothing was saved.',
                    [{ field: 'acknowledge', code: 'invalid_value', message: 'the content sent is not the adjusted set in force' }],
                );
            }
            const { basedOn: _previous, ...cells } = kept as PermissionExtensionParsed;
            row = {
                ...cells,
                ...(typeof basedOn === 'string' && basedOn !== '' ? { basedOn } : {}),
            } as PermissionExtensionParsed;
        }
        const storedBasedOn = stored?.status === 'adjusted' && isRecord(stored.extension) ? stored.extension.basedOn : undefined;
        const outcome: PermissionSetAdjustmentAnswerParsed['outcome'] = row === null
            ? (stored ? 'deleted' : 'unchanged')
            : keeps
                ? (storedBasedOn === row.basedOn ? 'unchanged' : 'saved')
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
        // A gate's refusal speaks the caller's language (`userMessage`).
        const userTextLocales = userTextLocalesOf(ec);
        let resolvedProtocol: AdjustmentProtocol | undefined;
        const protocolOf = async () => resolvedProtocol ??= await deps.resolveServiceOrLoud(context, 'protocol');
        const noProtocol = (): HttpDispatcherResult => ({
            handled: true,
            response: deps.error('The metadata protocol is not available, so nothing can be saved.', 503, { code: 'SERVICE_UNAVAILABLE' }),
        });

        // ── the type's authoring gate (save and dry run), before the
        //    confirmation and the pair: the save asks it again, so a refusal
        //    the save would answer is answered here, with nothing written ──
        if (outcome === 'saved') {
            const judging = await protocolOf();
            if (typeof judging?.writePermissionSetAdjustment !== 'function') return noProtocol();
            // Looked for before anything is asked: a protocol without the member
            // gives no verdict, and the write is never asked in its place.
            if (typeof judging.judgePermissionSetAdjustment !== 'function') {
                return {
                    handled: true,
                    response: deps.error(
                        'The metadata protocol does not support judging an adjustment before it is saved, so this door cannot '
                        + 'save it. Nothing was saved.',
                        503, { code: 'SERVICE_UNAVAILABLE' },
                    ),
                };
            }
            await judging.judgePermissionSetAdjustment({ name, packageId: pair, item: row as unknown as AnyRecord, userTextLocales });
        }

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
        const protocol = await protocolOf();
        if (typeof protocol?.writePermissionSetAdjustment !== 'function') return noProtocol();
        // The row's own gate, before the pair is ensured: the save judges the
        // row again, and a difference it refuses leaves nothing behind — not
        // even the empty pair a first adjustment would otherwise install.
        if (outcome !== 'deleted' && row !== null) {
            const refused = permissionExtensionItemRefusal(PERMISSION_EXTENSION_TYPE, { item: row, name, binding: pair, registry });
            if (refused) throw refused;
        }
        const actorId = typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId as string : undefined;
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
                    + `publish a draft it did not write. Discard it (\`DELETE /meta/${PERMISSION_EXTENSION_TYPE}/${name}?package=${pair}&state=draft\`), `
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
        const note = request.note?.trim() || (keeps ? `Permission set '${name}' adjustment kept as it is under the app's version ${row?.basedOn ?? '(unknown)'}.` : outcome === 'deleted' ? `Permission set '${name}' restored to the app's own.` : `Permission set '${name}' adjusted: ${describeCells(
            summary.cells.filter((c) => c.source !== 'app').map((c) => ({ kind: c.kind, target: c.target, ...(c.cell ? { cell: c.cell } : {}), from: undefined, to: c.value })),
        )}.`);
        // The protocol's one write of the row: the generic item doors refuse
        // any other write of it (ADR-0168 D3.3), so this is the only one.
        const written = await protocol.writePermissionSetAdjustment({
            name, packageId: pair, item: outcome === 'deleted' ? null : row as unknown as AnyRecord, parentVersion: live.version,
            ...(note !== undefined ? { note } : {}), ...(actorId !== undefined ? { actor: actorId } : {}),
            userTextLocales,
        });
        return { handled: true, response: deps.success({ ...answer, ...(written?.advisories ? { advisories: written.advisories } : {}) }) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
