// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] THE OBJECT DEFAULT VISIBILITY DOOR — an administrator sets
 * the default record visibility of an installed app's object, tighter or
 * wider than the app's, and record access follows at once.
 *
 *   GET /security/object-default-visibility           → every installed app's object, one entry each
 *   GET /security/object-default-visibility/:object   → that object's entry
 *   PUT /security/object-default-visibility/:object   → body `{ sharingModel, confirmWidening? }`
 *
 * An entry is `{ object, label, effective, appDefault, adjusted, adjustable,
 * reason?, unreadable?, package? }`: the value served, the app's value, whether
 * the customer's difference is in force, whether the object takes one, and
 * when it does not, why (`objectDefaultVisibilityUnavailability`,
 * `@objectstack/spec/data`). `unreadable: true` names a stored value that is
 * none of the three, which serves the object `private` until it is repaired
 * (ADR-0168 D4.7); a save through this door repairs it.
 *
 * ## The write — this key alone (ADR-0168 D3.1, R10)
 *
 * The customer's difference is the `sharingModel` of the object extension
 * row of the app's paired `.custom` package, the row Studio's added fields and
 * arrangement live in. The door writes that ONE key, through the metadata
 * protocol's own save, so every gate a save asks (the item gate's role judge
 * included) judges it, and the write-through serves it at once:
 *
 *  - the published row, as stored, with the key set (or taken off); a row
 *    left with nothing but its target is deleted;
 *  - a pending draft of that row, when one exists, with the same key set (or
 *    taken off) and every other key as stored, so publishing the draft later
 *    does not undo the change. The door never publishes a draft.
 *
 * A value equal to the app's current value is not stored: the key is taken
 * off, and the object follows the app again (ADR-0168 D2). A value wider than
 * the app's needs `confirmWidening: true` in the request; without it the
 * door answers `400 VALIDATION_FAILED` naming `confirmWidening`, and nothing
 * is written. `sharingModel: null` restores the app's value.
 *
 * Refused, with nothing written (ADR-0168 D5 rows 2–4): a platform object, an
 * object the app declares `controlled_by_parent` (the sentence names its
 * master), an object with no owner field. An object no installed package
 * ships is not this door's: its default visibility is its own declaration.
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
    isCustomSharingModel,
    objectDefaultVisibilityUnavailability,
    objectDefaultVisibilityUnavailableMessage,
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
export const OBJECT_DEFAULT_VISIBILITY_BODY_KEYS: readonly string[] = Object.freeze(['sharingModel', 'confirmWidening']);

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
    /** A stored difference that is none of the three values, served `private` (ADR-0168 D4.7). */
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

/** How wide a value is: its index in {@link CUSTOM_SHARING_MODELS}, narrowest first. */
const widthOf = (model: ServedSharingModel): number => (CUSTOM_SHARING_MODELS as readonly string[]).indexOf(model);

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

/** The request's write body: the value to store (`null` restores the app's) and the widening confirmation. */
function readWriteBody(body: unknown): { sharingModel: CustomSharingModel | null; confirmWidening: boolean } {
    if (!isRecord(body)) {
        throw validationFailure('The body is { sharingModel, confirmWidening? }.', [
            { field: '(body)', code: 'invalid_type', message: 'expected an object' },
        ]);
    }
    const unknownKeys = Object.keys(body).filter((k) => !OBJECT_DEFAULT_VISIBILITY_BODY_KEYS.includes(k));
    if (unknownKeys.length > 0) {
        throw validationFailure(
            `Unknown key${unknownKeys.length > 1 ? 's' : ''} ${unknownKeys.map((k) => `\`${k}\``).join(', ')}: the body is { sharingModel, confirmWidening? }.`,
            unknownKeys.map((k) => ({ field: k, code: 'unknown_field', message: 'not a field of this door' })),
        );
    }
    const value = body.sharingModel;
    if (value !== null && !isCustomSharingModel(value)) {
        const message = `\`sharingModel\` is one of ${CUSTOM_SHARING_MODELS.map((m) => `'${m}'`).join(', ')}, or null to `
            + 'restore the app\'s default visibility. `controlled_by_parent` is not a default visibility an adjustment sets.';
        // ADR-0114 D2 `FieldErrorCode` members in `details.fields[]`; `error.code` is the envelope's VALIDATION_FAILED.
        if (value === undefined) {
            throw validationFailure(message, [{ field: 'sharingModel', code: 'required', message: 'expected one of the three values, or null' }]);
        }
        throw validationFailure(message, [{ field: 'sharingModel', code: 'invalid_format', message: 'expected one of the three values, or null' }]);
    }
    const confirm = body.confirmWidening;
    if (confirm !== undefined && typeof confirm !== 'boolean') {
        throw validationFailure('`confirmWidening` is a boolean.', [
            { field: 'confirmWidening', code: 'invalid_type', message: 'expected a boolean' },
        ]);
    }
    return { sharingModel: value, confirmWidening: confirm === true };
}

/** The protocol members the write uses. */
interface VisibilityProtocol {
    saveMetaItem(request: AnyRecord): Promise<unknown>;
    deleteMetaItem(request: AnyRecord): Promise<unknown>;
    getMetaItem(request: AnyRecord): Promise<{ item?: unknown; version?: string | null } | undefined>;
    ensureCustomizationPackage?(request: { basePackageId: string }): Promise<{ packageId: string; created: boolean }>;
}

/** The stored row of a lifecycle: its body as stored and its version token. */
interface StoredRow {
    readonly body: AnyRecord;
    readonly version: string | undefined;
}

/** The engine member the door reads raw rows with. */
interface VisibilityEngine {
    find(object: string, query: AnyRecord): Promise<AnyRecord[] | null | undefined>;
}

/** Each lifecycle's row of the pair's extension of `object`, as stored. */
async function storedRows(
    ql: VisibilityEngine,
    protocol: VisibilityProtocol,
    object: string,
    pair: string,
): Promise<{ active?: StoredRow; draft?: StoredRow }> {
    const rows = (await ql.find('sys_metadata', {
        where: { type: OBJECT_EXTENSION_TYPE, name: object, package_id: pair },
        context: { isSystem: true },
    })) ?? [];
    const out: { active?: StoredRow; draft?: StoredRow } = {};
    for (const state of ['active', 'draft'] as const) {
        const row = rows.find((r) => r.state === state);
        if (!row) continue;
        const raw = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
        if (!isRecord(raw)) continue;
        // The version the save pins, as the item read serves it for this lifecycle.
        const read = await protocol.getMetaItem({
            type: OBJECT_EXTENSION_TYPE, name: object, packageId: pair, ...(state === 'draft' ? { state: 'draft' } : {}),
        }).catch(() => undefined);
        out[state] = { body: raw, version: typeof read?.version === 'string' ? read.version : undefined };
    }
    return out;
}

/** `body` with `sharingModel` set to `value`, or taken off for `null`; every other key as stored. */
function withSharingModel(body: AnyRecord, value: CustomSharingModel | null): AnyRecord {
    const { sharingModel: _previous, ...rest } = body;
    return value === null ? rest : { ...rest, sharingModel: value };
}

/** Whether a published body says nothing but its target (its default `priority` aside). */
function isEmptyExtension(body: AnyRecord): boolean {
    return Object.keys(body).every((key) => key === 'extend' || key === 'priority' || key.startsWith('_'));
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
    if (!verdict.allowed) return { handled: true, response: deps.error(verdict.message, 403) };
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
        const object = parts.length === 2 ? decodeURIComponent(parts[1]!) : undefined;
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

        // ── the write ───────────────────────────────────────────────────────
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
        if (value !== null && widthOf(value) > widthOf(entry.appDefault) && !write.confirmWidening) {
            throw validationFailure(
                `Setting object '${object}' to '${value}' is wider than the app's default visibility '${entry.appDefault}': more `
                + 'members will see its records. Send the request again with `confirmWidening: true` to confirm. Nothing was saved.',
                [{ field: 'confirmWidening', code: 'required', message: 'a wider default visibility needs confirmation' }],
            );
        }

        const protocol: VisibilityProtocol | undefined = await deps.resolveServiceOrLoud(context, 'protocol');
        if (typeof protocol?.saveMetaItem !== 'function' || typeof protocol.deleteMetaItem !== 'function') {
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

        const actor = typeof ec?.userId === 'string' ? ec.userId : undefined;
        const rows = await storedRows(ql, protocol, object, pair);
        // The pending draft first: if the published write is refused after it,
        // publishing the draft applies the administrator's value, never the
        // old one. Its other keys are written back as stored.
        if (rows.draft && (rows.draft.body.sharingModel ?? null) !== value) {
            await protocol.saveMetaItem({
                type: OBJECT_EXTENSION_TYPE, name: object, packageId: pair, mode: 'draft', actor,
                item: withSharingModel(rows.draft.body, value),
                ...(rows.draft.version !== undefined ? { parentVersion: rows.draft.version } : {}),
            });
        }
        if (rows.active) {
            const next = withSharingModel(rows.active.body, value);
            if (isEmptyExtension(next)) {
                await protocol.deleteMetaItem({ type: OBJECT_EXTENSION_TYPE, name: object, packageId: pair, state: 'active', actor });
            } else if ((rows.active.body.sharingModel ?? null) !== value) {
                await protocol.saveMetaItem({
                    type: OBJECT_EXTENSION_TYPE, name: object, packageId: pair, mode: 'publish', actor, item: next,
                    ...(rows.active.version !== undefined ? { parentVersion: rows.active.version } : {}),
                });
            }
        } else if (value !== null) {
            await protocol.saveMetaItem({
                type: OBJECT_EXTENSION_TYPE, name: object, packageId: pair, mode: 'publish', actor,
                item: { extend: object, sharingModel: value }, parentVersion: null,
            });
        }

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
