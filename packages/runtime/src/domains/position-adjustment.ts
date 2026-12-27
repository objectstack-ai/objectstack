// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] THE POSITION ADJUSTMENT DOOR — an administrator changes
 * which permission sets an installed app's position distributes, in place,
 * without copying the position:
 *
 *   PUT /security/positions/:name/adjustment
 *       body `{ addSets?, removeSets?, parentVersion?, note? }`
 *
 * `addSets` and `removeSets` are the position's difference AS EDITED, WHOLE:
 * the permission sets added to the app's position (each `{ name, package? }`,
 * `PositionExtensionAddedSetSchema`) and the app's own sets left out
 * (`PositionExtensionSchema`, `@objectstack/spec/identity`). The door finds the
 * app that ships the position (the security catalog's entry,
 * `adjustablePositionOwner`), and stores the difference as the position's
 * `position_extension` row in the app's paired `.custom` package, stamped with
 * `extend` (the position) and `basedOn` (the app's version). Both lists empty
 * deletes the row: the position is the app's declaration again (Setup's
 * 「恢复应用默认」). A difference equal to the stored row writes nothing.
 *
 * It is the twin of the permission-set adjustment door
 * (`./permission-set-adjustment.ts`) for the third of ADR-0168 D3's stored
 * differences, and the only write of the row: every generic item door refuses
 * a change of it and points here (`protocol-position-adjustment-judge.ts`,
 * `@objectstack/metadata-protocol`). ADR-0168 D3.2 names no confirmation for a
 * position's change, so the door asks none; Setup shows who gains or loses
 * access before it sends the request (`POST /security/access-impact`).
 *
 * ## Refused, nothing written
 *
 *  - `400 VALIDATION_ERROR` / `VALIDATION_FAILED`: a body that is not the
 *    shape above, or a difference the row's own gate refuses at save
 *    (`positionExtensionItemRefusal`: a set added twice, a set the app's
 *    position already declares, an agent ceiling set, a set no package holds,
 *    a removed set the position does not declare). The door asks that gate
 *    before it ensures the app's pair, so a refused first adjustment installs
 *    no pair either;
 *  - `400 VALIDATION_ERROR` (`reason: 'not_adjustable'`): a position no
 *    adjustment targets — an audience, a built-in identity position, a
 *    platform position, a position authored in this environment;
 *  - `404`: no position of the name — except the clearing request (both
 *    lists empty) on a name a pair still stores a row under: the orphan an
 *    app's upgrade left behind (the upgrade notices' 清理, #41804) is deleted
 *    as a restore deletes a row, and the answer says `deleted`;
 *  - `409 RESOURCE_CONFLICT` (`reason: 'changed_meanwhile'`): `parentVersion`
 *    names a row other than the one stored (`null`: the request was made
 *    against no row, and one is stored), or the row changed between the
 *    door's read and its write (the code the permission-set door answers);
 *  - `409 RESOURCE_CONFLICT`: a pending draft of the row the door did not
 *    write is stored; the door never publishes it nor deletes over it.
 *
 * ## The write — the protocol's one write of the row, through the item doors
 *
 * The door calls the protocol's `writePositionAdjustment`: a row to store is
 * saved `active` in one write carrying the request's `note` (or a sentence
 * naming the sets) and the caller as actor, so the one version in
 * `sys_metadata_history` carries both; an emptied row is deleted through the
 * delete door, and the deletion's history row carries the note too (the
 * request's, or a sentence saying the position is the app's again). Every
 * write is pinned (ADR-0008) to the active row the door read.
 *
 * ## The answer
 *
 * `{ position, package, customizationPackage, outcome, extension, advisories? }`:
 * `outcome` is `saved`, `deleted` or `unchanged`, `extension` the row as
 * stored now (`null`: none). `unchanged` means the same difference stored
 * under the app's current version: the same difference stored under an
 * earlier one is saved again with the new `basedOn` (「保持」 after an
 * upgrade, #41804). `advisories` is there when the write has something to
 * report: the approval flows, of any package, whose person may no longer make a
 * step's write, in the shape a metadata save answers
 * (`SaveMetaItemResponseSchema.advisories`). They refuse nothing.
 *
 * ## Authority
 *
 * The metadata door's own: `manage_metadata` (or `isSystem`), asked through
 * `metaWriteCapabilityVerdict` before anything is read, then the walled
 * catalog refusal. A delegated administrator does not operate it
 * (ADR-0168 D3): a delegated scope carries no `manage_metadata`.
 */

import { PositionExtensionSchema, type PositionExtensionParsed } from '@objectstack/spec/identity';
import { customizationBasePackageId, customizationPackageId } from '@objectstack/spec/kernel';
import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { isWritablePackage, positionExtensionItemRefusal } from '@objectstack/metadata-protocol';
import { POSITION_EXTENSION_TYPE, adjustablePositionOwner, securityCatalogReaderOf, userTextLocalesOf } from '@objectstack/core';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { catalogNotImplemented } from './own-door-bridge.js';
import { decodePathSegment } from '../path-segment.js';
import { fieldsFromZodIssues, validationFailure } from '../validation-failure.js';
import { multiReplicaPairCreationRefusal, multiReplicaPackageChangeError } from '../multi-replica-package-refusal.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The door's first path segment under `/security`. */
export const POSITION_ADJUSTMENT_SEGMENT = 'positions';
/** The door's third path segment. */
export const POSITION_ADJUSTMENT_ACTION = 'adjustment';

/** [AGENTS route rule 5] The closed query set: the door reads none (a position's name is one per environment). */
export const POSITION_ADJUSTMENT_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/** The body's keys; any other is refused. */
const BODY_KEYS: ReadonlySet<string> = new Set(['addSets', 'removeSets', 'parentVersion', 'note']);

/** [#37811-style 501] The catalog key answered when no paired customization package can be ensured. */
const PAIR_UNSUPPORTED_KEY = 'position_adjustment_pair_unsupported';

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Does this request belong to the door? Every `PUT` whose first segment is `positions` and third `adjustment`. */
export function isPositionAdjustmentWrite(parts: readonly string[], method: string): boolean {
    return method === 'PUT' && parts[0] === POSITION_ADJUSTMENT_SEGMENT && parts[2] === POSITION_ADJUSTMENT_ACTION;
}

/** The protocol members the door uses. */
interface AdjustmentProtocol {
    /** The one write of the row (`protocol-position-adjustment-write.ts`, `@objectstack/metadata-protocol`). */
    writePositionAdjustment?(request: {
        name: string; packageId: string; item: AnyRecord | null; parentVersion: string | null; note?: string; actor?: string;
        userTextLocales?: readonly string[];
    }): Promise<{ advisories?: RuntimeAuthoringIssue[] } | undefined>;
    getMetaItem?(request: AnyRecord): Promise<unknown>;
    /** The item's layers as the store holds them: `overlay` the stored row, `overlayVersion` its version token. */
    getMetaItemLayered?(request: AnyRecord, opts: { withVersion: true }): Promise<unknown>;
    ensureCustomizationPackage?(request: { basePackageId: string }): Promise<{ packageId: string; created: boolean }>;
}

/** JSON with every object's keys sorted: two spellings of the same difference compare equal. */
function canonicalJson(value: unknown): string {
    const sort = (v: unknown): unknown => Array.isArray(v)
        ? v.map(sort)
        : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
    return JSON.stringify(sort(value) ?? null);
}

/** The difference a row carries, comparable (`null`: no row). `basedOn` is advice and is not compared. */
function differenceOf(row: unknown): string | null {
    if (!isRecord(row)) return null;
    return canonicalJson([row.addSets ?? [], row.removeSets ?? []]);
}

/** The app version a row was written or kept under (`undefined`: none recorded). */
function basedOnOf(row: unknown): string | undefined {
    return isRecord(row) && typeof row.basedOn === 'string' ? row.basedOn : undefined;
}

const isNotFound = (err: any): boolean =>
    err?.status === 404 || err?.statusCode === 404 || err?.code === 'NO_DRAFT' || err?.code === 'RESOURCE_NOT_FOUND' || err?.code === 'NOT_FOUND';

/**
 * The pair's active row as stored, and its version token (`{ item: null, version: null }`: none).
 *
 * [#44842] Both are the store's, by the layered read, which asks it every time
 * and which the console takes the request's `parentVersion` from. The served
 * item read answers from the rows this server holds: after another server's
 * write they are the older ones for up to the overlay cache's bound, and a
 * request naming the row stored now was refused `changed_meanwhile` until then.
 */
async function readActiveRow(protocol: AdjustmentProtocol, name: string, packageId: string): Promise<{ item: unknown; version: string | null }> {
    if (typeof protocol.getMetaItemLayered !== 'function') return { item: null, version: null };
    try {
        const read = await protocol.getMetaItemLayered({ type: POSITION_EXTENSION_TYPE, name, packageId }, { withVersion: true }) as AnyRecord | null | undefined;
        const item = isRecord(read) ? read.overlay ?? null : null;
        return { item, version: item !== null && isRecord(read) && typeof read.overlayVersion === 'string' ? read.overlayVersion : null };
    } catch (err: any) {
        if (isNotFound(err)) return { item: null, version: null };
        throw err;
    }
}

/** A pending draft of the row is stored (`getMetaItem` with `state: 'draft'` answers one). */
async function pendingDraftExists(protocol: AdjustmentProtocol, name: string, packageId: string): Promise<boolean> {
    if (typeof protocol.getMetaItem !== 'function') return false;
    try {
        const read = await protocol.getMetaItem({ type: POSITION_EXTENSION_TYPE, name, packageId, state: 'draft' }) as AnyRecord | null | undefined;
        return isRecord(read) && read.item !== undefined && read.item !== null;
    } catch (err: any) {
        if (isNotFound(err)) return false;
        throw err;
    }
}

/** The `409` of a row other than the one the request (or the door) was made against. */
function changedMeanwhile(deps: DomainHandlerDeps, name: string, pair: string): HttpDispatcherResult {
    return {
        handled: true,
        response: deps.error(
            `The adjustment of position '${name}' in '${pair}' changed after this request read it. Read the position again `
            + 'and send the change again. Nothing was saved.',
            409, { code: 'RESOURCE_CONFLICT', reason: 'changed_meanwhile' },
        ),
    };
}

/** The sets a difference names, in a short phrase for the change note. */
function describeDifference(row: PositionExtensionParsed): string {
    const added = (row.addSets ?? []).map((s) => s.name);
    const removed = row.removeSets ?? [];
    return [
        added.length > 0 ? `adds ${added.join(', ')}` : '',
        removed.length > 0 ? `leaves out ${removed.join(', ')}` : '',
    ].filter(Boolean).join('; ');
}

/**
 * [#41804] The clearing request on a position no installed app ships any
 * more: the `position_extension` row a pair still stores under the name (an
 * orphan the upgrade notices list) is deleted through the protocol's one
 * write of the row, with the note and the actor. `undefined` when no pair
 * stores one (the caller answers its `404`); more than one pair storing one
 * is refused, since this door takes no package to choose between them.
 */
async function clearOrphanRow(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    registry: any,
    name: string,
    requestPin: string | null | undefined,
    requestNote: string,
): Promise<HttpDispatcherResult | undefined> {
    const pairs = [...new Set(
        (registry.listItems?.(POSITION_EXTENSION_TYPE) ?? [])
            .filter((item: unknown) => isRecord(item) && item.name === name && typeof item._packageId === 'string')
            .map((item: AnyRecord) => item._packageId as string)
            .filter((pkg: string) => customizationBasePackageId(pkg) !== null),
    )] as string[];
    if (pairs.length === 0) return undefined;
    if (pairs.length > 1) {
        return {
            handled: true,
            response: deps.error(
                `Position '${name}' is no longer shipped, and its adjustment is stored in more than one package (${pairs.join(', ')}). `
                + 'Remove the adjustment through each package\'s pair. Nothing was removed.',
                409, { code: 'RESOURCE_CONFLICT', reason: 'ambiguous_orphan' },
            ),
        };
    }
    const pair = pairs[0];
    const owner = customizationBasePackageId(pair) as string;
    const protocol: AdjustmentProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
    if (typeof protocol?.writePositionAdjustment !== 'function') {
        return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be removed.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
    }
    const live = await readActiveRow(protocol, name, pair);
    if (requestPin !== undefined && requestPin !== live.version) return changedMeanwhile(deps, name, pair);
    if (live.item === null) {
        return { handled: true, response: deps.success({ position: name, package: owner, customizationPackage: pair, outcome: 'unchanged', extension: null }) };
    }
    const ec: any = context.executionContext;
    const actorId = typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId as string : undefined;
    const written = await protocol.writePositionAdjustment({
        name, packageId: pair, item: null, parentVersion: live.version,
        note: requestNote || `Adjustment of position '${name}' removed: the app no longer ships the position.`,
        ...(actorId !== undefined ? { actor: actorId } : {}),
        userTextLocales: userTextLocalesOf(ec),
    });
    return {
        handled: true,
        response: deps.success({
            position: name, package: owner, customizationPackage: pair, outcome: 'deleted', extension: null,
            ...(written?.advisories ? { advisories: written.advisories } : {}),
        }),
    };
}

/** `PUT /security/positions/:name/adjustment`. */
export async function handlePositionAdjustmentWrite(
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
        type: POSITION_EXTENSION_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) return { handled: true, response: deps.error(walled.message, 403) };

    try {
        // ── shape: path, query, body ────────────────────────────────────────
        if (parts.length !== 3 || !parts[1]) {
            return { handled: true, response: deps.error('Path must be PUT /security/positions/:name/adjustment', 400) };
        }
        const name = decodePathSegment(parts[1], 'position name');
        const unknownQuery = unknownQueryParamRefusalMessage(query, POSITION_ADJUSTMENT_QUERY_PARAMS);
        if (unknownQuery !== undefined) {
            return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
        }
        const shapeSentence = 'The body is { addSets?, removeSets?, parentVersion?, note? }: the sets added to the app\'s '
            + 'position (each { name, package? }) and the app\'s own sets left out, as edited, whole.';
        const raw = body ?? {};
        if (!isRecord(raw)) throw validationFailure(shapeSentence, [{ field: '(body)', code: 'invalid_shape', message: 'an object' }]);
        const unknownKeys = Object.keys(raw).filter((key) => !BODY_KEYS.has(key));
        if (unknownKeys.length > 0) {
            throw validationFailure(shapeSentence, unknownKeys.map((key) => ({ field: key, code: 'unknown_field', message: `\`${key}\` is not a key of this body` })));
        }
        if (raw.parentVersion !== undefined && raw.parentVersion !== null && (typeof raw.parentVersion !== 'string' || raw.parentVersion === '')) {
            throw validationFailure(shapeSentence, [{ field: 'parentVersion', code: 'invalid_type', message: 'the version token the change was made against, or null for none' }]);
        }
        if (raw.note !== undefined && typeof raw.note !== 'string') {
            throw validationFailure(shapeSentence, [{ field: 'note', code: 'invalid_type', message: 'a sentence' }]);
        }
        const parsedDifference = PositionExtensionSchema.safeParse({
            extend: name,
            ...(raw.addSets !== undefined ? { addSets: raw.addSets } : {}),
            ...(raw.removeSets !== undefined ? { removeSets: raw.removeSets } : {}),
        });
        if (!parsedDifference.success) {
            throw validationFailure(shapeSentence, fieldsFromZodIssues(parsedDifference.error.issues as any, raw));
        }
        const difference = parsedDifference.data;
        const requestPin = raw.parentVersion as string | null | undefined;
        const requestNote = typeof raw.note === 'string' ? raw.note.trim() : '';

        // ── the position, and the app that ships it ─────────────────────────
        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const registry: any = ql?.registry;
        const catalog = ql ? securityCatalogReaderOf(ql) : undefined;
        if (!catalog || !registry) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read position '${name}': no security catalog is bound to this deployment's data engine.`,
                    503, { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        let position: Awaited<ReturnType<typeof catalog.resolve>>;
        try {
            position = await catalog.resolve('position', name);
        } catch (err: any) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot read the security catalog (${err?.message ?? String(err)}). Refusing rather than adjusting a position from a read that did not happen.`,
                    503, { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        if (!position) {
            // [#41804] An adjustment left behind by an app that no longer ships the
            // position (an orphan): the clearing request removes it, nothing else.
            const emptied = (difference.addSets ?? []).length === 0 && (difference.removeSets ?? []).length === 0;
            const orphan = emptied ? await clearOrphanRow(deps, context, registry, name, requestPin, requestNote) : undefined;
            if (orphan) return orphan;
            return { handled: true, response: deps.error(`Position '${name}' has no definition, so there is nothing to adjust.`, 404) };
        }
        const owner = adjustablePositionOwner(registry, position);
        const pairOf = owner === undefined ? undefined : customizationPackageId(owner);
        const notAdjustable = (): HttpDispatcherResult => ({
            handled: true,
            response: deps.error(
                `Position '${name}' takes no adjustment: only a position an installed app ships is adjusted in place. An `
                + 'audience, a built-in identity position and a platform position are not, and a position authored in this '
                + 'environment is edited directly. Nothing was saved.',
                400, { code: 'VALIDATION_ERROR', reason: 'not_adjustable' },
            ),
        });
        if (owner === undefined || pairOf === undefined || !pairOf.ok) return notAdjustable();
        const pair = pairOf.value;

        // ── what a save does ────────────────────────────────────────────────
        const empty = (difference.addSets ?? []).length === 0 && (difference.removeSets ?? []).length === 0;
        const basedOn = (registry.getPackage?.(owner)?.manifest as { version?: unknown } | undefined)?.version;
        const row: PositionExtensionParsed | null = empty ? null : {
            extend: name,
            ...(difference.addSets !== undefined && difference.addSets.length > 0 ? { addSets: difference.addSets } : {}),
            ...(difference.removeSets !== undefined && difference.removeSets.length > 0 ? { removeSets: difference.removeSets } : {}),
            ...(typeof basedOn === 'string' && basedOn !== '' ? { basedOn } : {}),
        };

        const protocol: AdjustmentProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
        if (typeof protocol?.writePositionAdjustment !== 'function') {
            return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be saved.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
        }
        const pairInstalled = registry.getPackage?.(pair) !== undefined;
        const live = pairInstalled ? await readActiveRow(protocol, name, pair) : { item: null, version: null };
        // The request's pin: the row it was made against is the row stored.
        if (requestPin !== undefined && requestPin !== live.version) return changedMeanwhile(deps, name, pair);
        const outcome: 'saved' | 'deleted' | 'unchanged' = row === null
            ? (live.item !== null ? 'deleted' : 'unchanged')
            // [#41804, ruling 7910347415] The same difference under another
            // app version is saved again: an ordinary save is how 「保持」 keeps
            // a position's adjustment, re-stamping `basedOn` and nothing else.
            : (differenceOf(live.item) === differenceOf(row) && basedOnOf(live.item) === row.basedOn ? 'unchanged' : 'saved');
        const answerOf = (extension: unknown, written?: { advisories?: RuntimeAuthoringIssue[] }) => ({
            handled: true as const,
            response: deps.success({
                position: name, package: owner, customizationPackage: pair, outcome, extension,
                ...(written?.advisories ? { advisories: written.advisories } : {}),
            }),
        });
        if (outcome === 'unchanged') return answerOf(live.item);
        // A position authored in the organization's own package has an owner too,
        // but a writable one (ADR-0070 D2), which has no pair: the ensure below
        // would refuse it as a conflict.
        if (!pairInstalled && isWritablePackage(ql, owner)) return notAdjustable();

        // ── the row's own gate, before the pair is ensured ──────────────────
        // The save judges the row again; asked here first, a difference it
        // refuses leaves nothing behind — not even the empty pair a first
        // adjustment would otherwise have installed for it.
        if (row !== null) {
            const refused = positionExtensionItemRefusal(POSITION_EXTENSION_TYPE, { item: row, name, binding: pair, registry });
            if (refused) throw refused;
        }

        // ── the write, through the item doors ───────────────────────────────
        const actorId = typeof ec?.userId === 'string' && ec.userId !== '' ? ec.userId as string : undefined;
        if (!pairInstalled) {
            if (typeof protocol.ensureCustomizationPackage !== 'function') {
                return catalogNotImplemented(deps, context, PAIR_UNSUPPORTED_KEY, { name, packageId: owner });
            }
            const oneReplica = await multiReplicaPairCreationRefusal(deps, context, ql, owner, `Adjusting position '${name}'`);
            if (oneReplica) throw multiReplicaPackageChangeError(oneReplica);
            await protocol.ensureCustomizationPackage({ basePackageId: owner });
        } else if (await pendingDraftExists(protocol, name, pair)) {
            return {
                handled: true,
                response: deps.error(
                    `A pending draft of the adjustment of position '${name}' is stored in '${pair}', and this door does not `
                    + `publish a draft it did not write. Discard it (\`DELETE /meta/${POSITION_EXTENSION_TYPE}/${name}?package=${pair}&state=draft\`), `
                    + 'then send the request again. Nothing was saved.',
                    409, { code: 'RESOURCE_CONFLICT' },
                ),
            };
        }
        const keptOnly = row !== null && differenceOf(live.item) === differenceOf(row);
        const note = requestNote || (keptOnly ? `Position '${name}' adjustment kept as it is under the app's version ${row.basedOn ?? '(unknown)'}.` : row === null ? `Position '${name}' restored to the app's own.` : `Position '${name}' adjusted: ${describeDifference(row)}.`);
        // The protocol's one write of the row: the generic item doors refuse
        // any other write of it (ADR-0168 D3.2), so this is the only one.
        const written = await protocol.writePositionAdjustment({
            name, packageId: pair, item: row as unknown as AnyRecord | null, parentVersion: live.version,
            ...(note !== undefined ? { note } : {}), ...(actorId !== undefined ? { actor: actorId } : {}),
            userTextLocales: userTextLocalesOf(ec),
        });
        return answerOf(row, written);
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
