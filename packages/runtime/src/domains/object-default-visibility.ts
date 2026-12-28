// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] THE OBJECT DEFAULT VISIBILITY DOOR — an administrator sets
 * the default record visibility of an installed app's object, tighter or
 * wider than the app's, and record access follows at once.
 *
 *   GET /security/object-default-visibility           → every installed app's object, one entry each
 *   GET /security/object-default-visibility/:object   → that object's entry
 *   PUT /security/object-default-visibility/:object   → body `{ sharingModel, confirmWidening?, changeNote? }`, or `{ acknowledge: true, changeNote? }`
 *
 * An entry is `{ object, label, effective, appDefault, adjusted, adjustable,
 * reason?, unreadable?, package? }`: the value served, the app's value, whether
 * the customer's difference is in force, whether the object takes one, and
 * when it does not, why (`objectDefaultVisibilityUnavailability`,
 * `@objectstack/spec/data`). `unreadable: true` names a stored value that is
 * none of the three, which serves the object `private` until it is repaired
 * (ADR-0168 D4.7); a save through this door repairs it.
 *
 * ## The write — this key alone, with its `basedOn` (ADR-0168 D3.1, D3, R10)
 *
 * The customer's difference is the `sharingModel` of the object extension
 * row of the app's paired `.custom` package, the row Studio's added fields and
 * arrangement live in. The door writes that ONE key (and its `basedOn`) through the metadata
 * protocol's `writeObjectDefaultVisibility`, its one write, which saves and
 * deletes through the protocol's own doors, so every gate a save asks (the
 * item gate's role judge included) judges it, the history and audit rows are
 * written, and the write-through serves it at once. The generic doors (save,
 * draft promotion, restore, delete) refuse any other change of the key:
 *
 *  - the published row, as stored, with the key set (or taken off); a row
 *    left with nothing but its target is deleted;
 *  - beside the key, `basedOn`: the app's version (its package manifest's
 *    `version`) at the write, advice for the upgrade notice only (ADR-0168
 *    D3), taken off with the key;
 *  - a pending draft of that row, when one exists, with the same key set (or
 *    taken off) and every other key as stored, so publishing the draft later
 *    does not undo the change. The door never publishes a draft.
 *
 * A value equal to the app's current value is not stored: the key is taken
 * off, and the object follows the app again (ADR-0168 D2). A value wider than
 * the app's needs `confirmWidening: true` and a `changeNote` (why the wider
 * value, a sentence) in the request; without either the door answers `400
 * VALIDATION_FAILED` naming each field it lacks, and nothing is written.
 * `sharingModel: null` restores the app's value. The note, sent with any
 * value, is the change note of the history row the write leaves
 * (`sys_metadata_history.change_note`), so an audit reader sees why.
 *
 * Refused, with nothing written (ADR-0168 D5 rows 2–4): a platform object, an
 * object the app declares `controlled_by_parent` (the sentence names its
 * master), an object with no owner field. An object no installed package
 * ships is not this door's: its default visibility is its own declaration.
 * One exception (#41804): `sharingModel: null` on such an object, when a
 * pair still stores a value for it (inert since an upgrade made the object a
 * detail or took its owner field, the orphan the upgrade notices' 清理
 * removes), takes the value off as any restore does.
 *
 * ## 「保持」 — `{ acknowledge: true }` (#41804, ruling 7910347415)
 *
 * After an app upgrade the administrator keeps the stored value as it is: the
 * door writes the same value again with the app's current version as its
 * `basedOn`, so the upgrade notice stops listing it. No value changes, so no
 * widening is confirmed and no sharing rule is reconciled
 * (`reconciledRules: null`). Refused `400 VALIDATION_FAILED`, nothing
 * written: `acknowledge` beside `sharingModel` or `confirmWidening`, an
 * object with no stored value, or a stored value that is none of the three.
 *
 * ## After the write (ADR-0168 M1)
 *
 * The declared and authored sharing rules of the object are reconciled
 * (`sharingRules.evaluateAllRulesForObject`): a rule's grants are not written
 * while an object is public, so without this a rule shares nothing on the
 * records that exist when the object turns private. The answer counts the
 * rules reconciled (`reconciledRules`); a deployment with no sharing-rule
 * service answers `null` there.
 *
 * ## Authority
 *
 * The metadata door's own: `manage_metadata` (or `isSystem`), asked through
 * `metaWriteCapabilityVerdict`, for the read as for the write, and the walled
 * catalog refusal under `isolated` / `group`. A delegated administrator does
 * not operate it (ADR-0168 D3). The query set is closed and empty.
 */

import {
    CUSTOM_SHARING_MODELS,
    companyDefaultVisibilityRefusal,
    defaultVisibilityReach,
    isCustomSharingModel,
    objectDefaultVisibilityUnavailability,
    objectDefaultVisibilityUnavailableMessage,
    widensDefaultVisibility,
    type CustomSharingModel,
    type ObjectDefaultVisibilityUnavailability,
} from '@objectstack/spec/data';
import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict, installedManifestsOf, pairsOf } from '@objectstack/metadata-core';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { catalogNotImplemented } from './own-door-bridge.js';
import { validationFailure } from '../validation-failure.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The door's first path segment under `/security`. */
export const OBJECT_DEFAULT_VISIBILITY_SEGMENT = 'object-default-visibility';

/** The metadata type the difference is a key of. */
const OBJECT_EXTENSION_TYPE = 'object_extension';

/** The body keys the write reads — the closed set. */
export const OBJECT_DEFAULT_VISIBILITY_BODY_KEYS: readonly string[] = Object.freeze(['sharingModel', 'confirmWidening', 'changeNote', 'acknowledge']);

/** The query parameters the door reads: none. */
const QUERY_PARAMS: readonly string[] = Object.freeze([]);

/** A served default visibility, as the sharing service reads it. */
export type ServedSharingModel = CustomSharingModel | 'controlled_by_parent';

/** One object's entry in the read form. */
export interface ObjectDefaultVisibilityEntry {
    readonly object: string;
    readonly label?: string;
    /** The value served. */
    readonly effective: ServedSharingModel;
    /** The app's current value. */
    readonly appDefault: ServedSharingModel;
    /** Whether the customer's difference is in force. */
    readonly adjusted: boolean;
    /** Whether the object takes a difference. */
    readonly adjustable: boolean;
    /** Why it does not, when it does not. */
    readonly reason?: ObjectDefaultVisibilityUnavailability;
    /** A stored difference that is no known value, served `private` (ADR-0168 D4.7). */
    readonly unreadable?: true;
    /** The app's paired `.custom` package, where the difference is stored. */
    readonly package?: string;
}

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Does this request belong to the door? `GET`/`PUT` under the segment, any depth (the arm refuses a wrong shape). */
export function isObjectDefaultVisibilityRequest(parts: readonly string[], method: string): boolean {
    return parts[0] === OBJECT_DEFAULT_VISIBILITY_SEGMENT && (method === 'GET' || method === 'PUT');
}

/** The registry members the door reads. */
interface VisibilityRegistry {
    getObject(name: string): unknown;
    getAllObjects?(): unknown[];
    getObjectOwner?(name: string): { packageId: string | undefined; definition?: unknown } | undefined;
    getObjectContributors?(name: string): Array<{ packageId: string; ownership: string; definition?: unknown }>;
    getPackage?(id: string): { readonly manifest?: unknown } | undefined;
}

/**
 * The value the sharing service serves for a declaration
 * (`effectiveSharingModel`, `@objectstack/plugin-sharing`): an unset model is
 * public on a platform object and `private` on any other; a value it does not
 * know fails closed to `private`.
 */
export function servedSharingModelOf(definition: unknown): ServedSharingModel {
    const declared = isRecord(definition) ? definition.sharingModel : undefined;
    if (declared === 'controlled_by_parent' || isCustomSharingModel(declared)) return declared;
    if (declared == null && objectDefaultVisibilityUnavailability(definition) === 'platform_object') return 'public_read_write';
    return 'private';
}

/** How wide a value is: how far it reaches for reading, and for changing. */
const widthOf = (model: ServedSharingModel) => defaultVisibilityReach(model);

/** What more members do under `to` than under `from`: see, change, or both. */
function widerWords(from: ServedSharingModel, to: ServedSharingModel): string {
    const before = widthOf(from);
    const after = widthOf(to);
    return [...(after.read > before.read ? ['see'] : []), ...(after.write > before.write ? ['change'] : [])].join(' and ');
}

/** The pair's `sharingModel` as the registry holds it, the pair served first, or `undefined` when none writes it. */
function pairValueOf(registry: VisibilityRegistry, object: string, pairs: readonly string[]): { packageId: string; value: unknown } | undefined {
    const contributors = registry.getObjectContributors?.(object) ?? [];
    for (const pair of pairs) {
        const body = contributors.find((c) => c.ownership === 'extend' && c.packageId === pair)?.definition;
        if (isRecord(body) && body.sharingModel !== undefined && body.sharingModel !== null) {
            return { packageId: pair, value: body.sharingModel };
        }
    }
    return undefined;
}

/** One object's entry, or `undefined` when no installed package ships it. */
export function objectDefaultVisibilityEntry(registry: VisibilityRegistry, object: string): ObjectDefaultVisibilityEntry | undefined {
    const served = registry.getObject(object);
    const owner = registry.getObjectOwner?.(object);
    if (!isRecord(served) || typeof owner?.packageId !== 'string' || owner.packageId === '') return undefined;
    const declared = owner.definition ?? served;
    const label = typeof served.label === 'string' ? served.label : undefined;
    const reason = objectDefaultVisibilityUnavailability(declared) ?? objectDefaultVisibilityUnavailability(served);
    const appDefault = servedSharingModelOf(declared);
    const effective = servedSharingModelOf(served);
    const pairs = pairsOf(owner.packageId, installedManifestsOf(registry));
    const written = reason === undefined ? pairValueOf(registry, object, pairs) : undefined;
    return {
        object,
        ...(label !== undefined ? { label } : {}),
        effective,
        appDefault,
        adjusted: written !== undefined,
        adjustable: reason === undefined,
        ...(reason !== undefined ? { reason } : {}),
        ...(written !== undefined && !isCustomSharingModel(written.value) ? { unreadable: true as const } : {}),
        ...(pairs.length > 0 ? { package: pairs[0] } : {}),
    };
}

/** The body's shape, as the refusals of a malformed one say it. */
const BODY_SHAPE = '{ sharingModel, confirmWidening?, changeNote? } or { acknowledge: true, changeNote? }';

/**
 * The request's write body: the value to store (`null` restores the app's),
 * the widening confirmation and the change note (trimmed; `undefined` when
 * absent or blank).
 */
function readWriteBody(body: unknown): { sharingModel: CustomSharingModel | null; confirmWidening: boolean; changeNote: string | undefined; acknowledge: boolean } {
    if (!isRecord(body)) {
        throw validationFailure(`The body is ${BODY_SHAPE}.`, [
            { field: '(body)', code: 'invalid_type', message: 'expected an object' },
        ]);
    }
    const unknownKeys = Object.keys(body).filter((k) => !OBJECT_DEFAULT_VISIBILITY_BODY_KEYS.includes(k));
    if (unknownKeys.length > 0) {
        throw validationFailure(
            `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')}: the body is ${BODY_SHAPE}.`,
            unknownKeys.map((k) => ({ field: k, code: 'unknown_field', message: 'not a field of this door' })),
        );
    }
    if (body.acknowledge !== undefined) {
        if (body.acknowledge !== true) {
            throw validationFailure('`acknowledge` is `true`: it keeps the stored value as it is.', [
                { field: 'acknowledge', code: 'invalid_value', message: 'expected true' },
            ]);
        }
        const beside = ['sharingModel', 'confirmWidening'].filter((k) => body[k] !== undefined);
        if (beside.length > 0) {
            throw validationFailure(
                `\`acknowledge: true\` keeps the stored value as it is, so it takes no ${beside.map((k) => `\`${k}\``).join(' or ')}: the body is ${BODY_SHAPE}.`,
                beside.map((k) => ({ field: k, code: 'unknown_field', message: 'not taken beside acknowledge' })),
            );
        }
    }
    const acknowledge = body.acknowledge === true;
    const value = acknowledge ? null : body.sharingModel;
    if (value !== null && !isCustomSharingModel(value)) {
        const message = `\`sharingModel\` is one of ${CUSTOM_SHARING_MODELS.map((m) => `'${m}'`).join(', ')}, or null to `
            + 'restore the app\'s default visibility. `controlled_by_parent` is not a default visibility an adjustment sets.';
        // ADR-0114 D2 `FieldErrorCode` members in `details.fields[]`; `error.code` is the envelope's VALIDATION_FAILED.
        if (value === undefined) {
            throw validationFailure(message, [{ field: 'sharingModel', code: 'required', message: 'expected one of the values, or null' }]);
        }
        throw validationFailure(message, [{ field: 'sharingModel', code: 'invalid_format', message: 'expected one of the values, or null' }]);
    }
    const confirm = body.confirmWidening;
    if (confirm !== undefined && typeof confirm !== 'boolean') {
        throw validationFailure('`confirmWidening` is a boolean.', [
            { field: 'confirmWidening', code: 'invalid_type', message: 'expected a boolean' },
        ]);
    }
    const note = body.changeNote;
    if (note !== undefined && typeof note !== 'string') {
        throw validationFailure('`changeNote` is a sentence saying why the default visibility changes.', [
            { field: 'changeNote', code: 'invalid_type', message: 'expected a string' },
        ]);
    }
    const changeNote = typeof note === 'string' && note.trim() !== '' ? note.trim() : undefined;
    return { sharingModel: value, confirmWidening: confirm === true, changeNote, acknowledge };
}

/** The protocol members the write uses. */
interface VisibilityProtocol {
    /** The one write of the key (`@objectstack/metadata-protocol`, `protocol-object-default-visibility-write.ts`). */
    writeObjectDefaultVisibility?(request: {
        object: string; packageId: string; sharingModel: CustomSharingModel | null; basedOn?: string; actor?: string; message?: string;
    }): Promise<unknown>;
    ensureCustomizationPackage?(request: { basePackageId: string }): Promise<{ packageId: string; created: boolean }>;
}

/** `GET` / `PUT /security/object-default-visibility[/:object]`. */
export async function handleObjectDefaultVisibilityRequest(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    method: string,
    body: unknown,
    context: HttpProtocolContext,
    query?: unknown,
): Promise<HttpDispatcherResult> {
    // ── authority ───────────────────────────────────────────────────────────
    const ec: any = context.executionContext;
    const verdict = metaWriteCapabilityVerdict({
        isSystem: ec?.isSystem === true,
        systemPermissions: ec?.systemPermissions,
        operation: 'save',
    });
    // The verdict's own text speaks of saving; a read names what was asked for.
    if (!verdict.allowed) {
        const message = method === 'GET'
            ? 'Reading the default visibility of installed apps\' objects requires the `manage_metadata` capability.'
            : verdict.message;
        return { handled: true, response: deps.error(message, 403) };
    }
    const walled = walledCatalogWriteVerdict({
        type: OBJECT_EXTENSION_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) return { handled: true, response: deps.error(walled.message, 403) };

    try {
        // ── shape ───────────────────────────────────────────────────────────
        const unknownQuery = unknownQueryParamRefusalMessage(query, QUERY_PARAMS);
        if (unknownQuery !== undefined) {
            return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
        }
        if (parts.length > 2 || (method === 'PUT' && parts.length !== 2) || (parts.length === 2 && !parts[1])) {
            return {
                handled: true,
                response: deps.error(
                    'Path must be GET /security/object-default-visibility, or GET / PUT /security/object-default-visibility/:object',
                    400,
                ),
            };
        }
        let object: string | undefined;
        try {
            object = parts.length === 2 ? decodeURIComponent(parts[1]!) : undefined;
        } catch {
            return {
                handled: true,
                response: deps.error('The object name in the path is not a valid URL-encoded segment.', 400, { code: 'VALIDATION_ERROR' }),
            };
        }
        const write = method === 'PUT' ? readWriteBody(body) : undefined;

        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const registry: VisibilityRegistry | undefined = ql?.registry;
        if (!registry || typeof registry.getObject !== 'function') {
            return {
                handled: true,
                response: deps.error('No data engine is bound to this deployment, so no object can be read.', 503, { code: 'SERVICE_UNAVAILABLE' }),
            };
        }

        // ── the read form ───────────────────────────────────────────────────
        if (object === undefined) {
            const objects: ObjectDefaultVisibilityEntry[] = [];
            for (const served of registry.getAllObjects?.() ?? []) {
                const name = isRecord(served) && typeof served.name === 'string' ? served.name : undefined;
                const entry = name === undefined ? undefined : objectDefaultVisibilityEntry(registry, name);
                if (entry) objects.push(entry);
            }
            objects.sort((a, b) => a.object.localeCompare(b.object));
            return { handled: true, response: deps.success({ objects }) };
        }
        const entry = objectDefaultVisibilityEntry(registry, object);
        if (!entry) {
            return {
                handled: true,
                response: deps.error(
                    `Object '${object}' is not an object an installed package ships, so it has no app default visibility to `
                    + 'adjust: set its own `sharingModel` instead.',
                    404,
                ),
            };
        }
        if (write === undefined) return { handled: true, response: deps.success(entry) };

        // ── 「保持」: the stored value written again under the app's version ──
        if (write.acknowledge) {
            const owner = registry.getObjectOwner?.(object);
            const stored = entry.adjustable
                ? pairValueOf(registry, object, pairsOf(owner?.packageId ?? '', installedManifestsOf(registry)))
                : undefined;
            if (stored === undefined || !isCustomSharingModel(stored.value)) {
                throw validationFailure(
                    `Object '${object}' has no readable stored default visibility to keep${entry.adjustable ? '' : ' (it takes none any more)'}. Nothing was saved.`,
                    [{ field: 'acknowledge', code: 'invalid_value', message: 'nothing stored to keep' }],
                );
            }
            const protocol: VisibilityProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
            if (typeof protocol?.writeObjectDefaultVisibility !== 'function') {
                return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be saved.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
            }
            const version = (registry.getPackage?.(owner!.packageId!)?.manifest as { version?: unknown } | undefined)?.version;
            await protocol.writeObjectDefaultVisibility({
                object, packageId: stored.packageId, sharingModel: stored.value,
                ...(typeof version === 'string' && version !== '' ? { basedOn: version } : {}),
                ...(typeof ec?.userId === 'string' ? { actor: ec.userId } : {}),
                message: write.changeNote ?? `Default visibility of '${object}' kept as it is under the app's version ${typeof version === 'string' && version !== '' ? version : '(unknown)'}.`,
            });
            const after = objectDefaultVisibilityEntry(registry, object) ?? entry;
            return { handled: true, response: deps.success({ ...after, reconciledRules: null }) };
        }

        // ── the write ───────────────────────────────────────────────────────
        // [#41804] An object that takes no default visibility any more (the app
        // made it a detail, or took its owner field away) while a pair still
        // stores one for it: the value is inert (an orphan the upgrade notices
        // list), and the clearing request takes it off, nothing else.
        const inert = !entry.adjustable && write.sharingModel === null
            ? pairValueOf(registry, object, pairsOf(registry.getObjectOwner?.(object)?.packageId ?? '', installedManifestsOf(registry)))
            : undefined;
        if (inert !== undefined) {
            const protocol: VisibilityProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
            if (typeof protocol?.writeObjectDefaultVisibility !== 'function') {
                return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be removed.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
            }
            await protocol.writeObjectDefaultVisibility({
                object, packageId: inert.packageId, sharingModel: null,
                ...(typeof ec?.userId === 'string' ? { actor: ec.userId } : {}),
                message: write.changeNote ?? `Default visibility of '${object}' removed: the object takes none any more.`,
            });
            const after = objectDefaultVisibilityEntry(registry, object) ?? entry;
            return { handled: true, response: deps.success({ ...after, reconciledRules: null }) };
        }
        if (!entry.adjustable) {
            const owner = registry.getObjectOwner?.(object);
            const message = objectDefaultVisibilityUnavailableMessage(object, entry.reason!, owner?.definition ?? registry.getObject(object), (master) => {
                const label = (registry.getObject(master) as { label?: unknown } | undefined)?.label;
                return typeof label === 'string' && label !== '' ? label : undefined;
            });
            return { handled: true, response: deps.error(message, 400, { code: 'VALIDATION_ERROR', reason: entry.reason }) };
        }
        // A value equal to the app's is not stored (ADR-0168 D2): the key comes off.
        const value: CustomSharingModel | null = write.sharingModel === entry.appDefault ? null : write.sharingModel;
        // "Own company" needs records that name one (ADR-0168 D3.1): never saved where nothing would enforce it.
        const refusal = companyDefaultVisibilityRefusal(registry.getObjectOwner?.(object)?.definition ?? registry.getObject(object), value);
        if (refusal !== undefined) {
            throw validationFailure(`${refusal} Nothing was saved.`, [
                { field: 'sharingModel', code: 'invalid_value', message: 'the records of this object name no company' },
            ]);
        }
        // A wider value is confirmed and says why: both, or nothing is written. Who reads
        // and who changes are compared apart, and one that is wider is enough.
        if (value !== null && widensDefaultVisibility(entry.appDefault, value) && (!write.confirmWidening || write.changeNote === undefined)) {
            const lacking = [
                ...(!write.confirmWidening ? [{ field: 'confirmWidening', code: 'required', message: 'a wider default visibility needs confirmation' }] : []),
                ...(write.changeNote === undefined ? [{ field: 'changeNote', code: 'required', message: 'a wider default visibility needs a note saying why' }] : []),
            ];
            throw validationFailure(
                `Setting object '${object}' to '${value}' is wider than the app's default visibility '${entry.appDefault}': more `
                + `members will ${widerWords(entry.appDefault, value)} its records. Send the request again with ${lacking.map((f) => f.field === 'confirmWidening' ? '`confirmWidening: true` to confirm' : 'a `changeNote` saying why').join(' and ')}. `
                + 'Nothing was saved.',
                lacking,
            );
        }

        const protocol: VisibilityProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
        if (typeof protocol?.writeObjectDefaultVisibility !== 'function') {
            return { handled: true, response: deps.error('The metadata protocol is not available, so nothing can be saved.', 503, { code: 'SERVICE_UNAVAILABLE' }) };
        }
        const owner = registry.getObjectOwner!(object)!;
        let pair = entry.package;
        if (pair === undefined || registry.getPackage?.(pair) === undefined) {
            if (value === null) {
                // Nothing stored and nothing to store.
                return { handled: true, response: deps.success({ ...entry, reconciledRules: null }) };
            }
            if (typeof protocol.ensureCustomizationPackage !== 'function') {
                return catalogNotImplemented(deps, context, 'object_default_visibility_pair_unsupported', { name: object, packageId: owner.packageId! });
            }
            pair = (await protocol.ensureCustomizationPackage({ basePackageId: owner.packageId! })).packageId;
        }

        // The key alone (with its `basedOn`), in the pair's pending draft and published row: the
        // protocol's one write of it, which the generic doors refuse.
        // The app's version at the write, stamped beside the key (ADR-0168 D3).
        const basedOn = (registry.getPackage?.(owner.packageId!)?.manifest as { version?: unknown } | undefined)?.version;
        await protocol.writeObjectDefaultVisibility({
            object, packageId: pair, sharingModel: value,
            ...(typeof basedOn === 'string' && basedOn !== '' ? { basedOn } : {}),
            ...(typeof ec?.userId === 'string' ? { actor: ec.userId } : {}),
            ...(write.changeNote !== undefined ? { message: write.changeNote } : {}),
        });

        // ── after the write: the object's sharing rules (ADR-0168 M1) ──────
        const rules = await deps.resolveService(context, 'sharingRules', context.environmentId);
        const reconciledRules = typeof rules?.evaluateAllRulesForObject === 'function'
            ? await rules.evaluateAllRulesForObject(object)
            : null;
        const after = objectDefaultVisibilityEntry(registry, object) ?? entry;
        return { handled: true, response: deps.success({ ...after, reconciledRules }) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
