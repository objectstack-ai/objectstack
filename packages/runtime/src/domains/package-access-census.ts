// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 R8, epic phase 2, S30 / S46] THE PACKAGE ACCESS CENSUS DOOR —
 * before a package is disabled or uninstalled, what that does to access,
 * read-only:
 *
 *   GET /security/package-access-census?package=ID
 *
 * The confirmations that disable and delete a package (Setup → Packages and
 * Studio's package menu share them) read it, so an administrator sees the
 * consequences before confirming.
 *
 * ## A pair (`APP.custom`, ADR-0146 D3)
 *
 * The customer's access adjustments live in an app's paired `.custom`
 * package (ADR-0168 D3). Disabling the pair withholds every one of them, and
 * deleting it removes them (ruling A on the pair uninstall): either way each
 * cell returns to the app's value. The door lists each adjusted cell with its
 * direction, by THE classification the findings door and the upgrade plan
 * read (`classifyAccessAdjustments`, `@objectstack/core`), against the app as
 * installed now, and the fields its objects carry beside it once the pair is
 * gone (`fieldsBesideApp`):
 *
 *  - `tightening` — the customer's value grants less than the app's
 *    (`in_force_narrower_than_app`): it stops applying, and access WIDENS
 *    back to the app's default (risk R8, the fail-open the dialog exists for);
 *  - `widening` — it grants more (`in_force_wider_than_app`): it is taken back.
 *
 * Every other class (equal to the app's value, an orphan, an unreadable row)
 * changes nothing in force when the pair goes, and is only counted
 * (`otherAdjustments`). So is a cell on a field the pair itself adds: the
 * field goes with the pair, and no value of the app's takes its place. So is a
 * permission cell on an object the pair itself CREATED, or on a field of one,
 * for the same reason. An object of the app's stays listed, also where the pair
 * extends it: the pair is then a layer of that object, not its owner.
 * `customFields` counts the fields the pair adds through its object extensions.
 *
 * A pair that is already disabled has nothing in force: the registry serves
 * none of its rows, so the door answers `packageDisabled: true` and lists
 * nothing, rather than reading "no adjustment" off a read it cannot make.
 *
 * ## The app's permission sets, named from outside (S30)
 *
 * For an app — and for a pair, about its app, since an app is uninstalled
 * only after its pair is removed (ADR-0146 D3) — the door lists every place
 * outside the app and its pair that names one of the app's permission sets:
 * an `addSets` entry of another pair's position adjustment, and a position's
 * `permissionSets` (a customer position, or another package's). After the
 * app is uninstalled they resolve to nothing and grant nothing; nothing
 * cleans them (`cleanup-package-permissions.ts` revokes user grant rows by
 * the declared name and package only), and the boot reference report names
 * them. A bare name another installed package also holds is not listed: it
 * still resolves after the uninstall.
 *
 * ## Authority and refusals
 *
 *  - `403`: no `manage_metadata` (or `isSystem`), asked through
 *    `metaWriteCapabilityVerdict` before anything is read — the holders of
 *    the disable and uninstall doors — and the walled catalog refusal under
 *    `isolated` / `group`;
 *  - `400 VALIDATION_ERROR`: a method other than GET, a path below the
 *    segment, no `package`, or any other query parameter;
 *  - `404`: no package of that id is installed;
 *  - `503 SERVICE_UNAVAILABLE`: no registry to read, or a read that throws.
 *
 * It writes nothing.
 */

import { metaWriteCapabilityVerdict, walledCatalogWriteVerdict } from '@objectstack/metadata-core';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { customizationBasePackageId } from '@objectstack/spec/kernel';
import {
    OBJECT_EXTENSION_TYPE,
    POSITION_EXTENSION_TYPE,
    appAccessSideOf,
    classifyAccessAdjustments,
    compareAccessAdjustmentFindings,
    fieldsBesideApp,
    readAccessAdjustmentRows,
    type AccessAdjustmentFinding,
    type AccessAdjustmentRegistry,
} from '@objectstack/core';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The door's path segment under `/security`. */
export const PACKAGE_ACCESS_CENSUS_SEGMENT = 'package-access-census';

/** [AGENTS route rule 5] The closed query set. */
export const PACKAGE_ACCESS_CENSUS_QUERY_PARAMS: readonly string[] = Object.freeze(['package']);

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag => typeof value === 'object' && value !== null && !Array.isArray(value);
const labelOf = (item: unknown): string | undefined =>
    isBag(item) && typeof item.label === 'string' && item.label !== '' ? item.label : undefined;

/** The registry reads the census makes (ObjectQL's `SchemaRegistry` carries them). */
export type CensusRegistry = AccessAdjustmentRegistry & {
    getObject?(name: string): unknown;
};

/** The direction of an adjusted cell: what the customer's value does against the app's. */
export type CensusDirection = 'tightening' | 'widening';

/** One adjusted cell in force, with what stops applying when the pair goes. */
export interface CensusAdjustment {
    direction: CensusDirection;
    /** `object_extension` (default visibility), `position_extension` or `permission_extension`. */
    type: AccessAdjustmentFinding['type'];
    /** The object, position or permission set the row is filed under. */
    name: string;
    /** Its label, when it has one. */
    label?: string;
    /** The cell (`AccessAdjustmentFinding.cell`): `sharingModel`, `objects.OBJECT.CELL`, `addSets.SET`, … */
    cell?: string;
    /** The object a cell under `objects.` or `fields.` is about, with its label. */
    object?: string;
    objectLabel?: string;
    /** The set an `addSets.` / `removeSets.` cell names, with its label. */
    set?: string;
    setLabel?: string;
    /** The customer's value, and the app's value it returns to. */
    value?: unknown;
    appValue?: unknown;
}

/** A place outside the app that names one of its permission sets. */
export interface CensusReference {
    /** `position_extension`: an `addSets` entry of another pair's position adjustment; `position`: a position's `permissionSets`. */
    via: typeof POSITION_EXTENSION_TYPE | 'position';
    /** The position, and its label. */
    position: string;
    positionLabel?: string;
    /** The package the referencing row belongs to. */
    package?: string;
    /** The app's set it names, and its label. */
    set: string;
    setLabel?: string;
}

/** The door's answer. */
export interface PackageAccessCensus {
    package: string;
    /** `pair`: an app's `.custom` package; `package`: any other. */
    kind: 'pair' | 'package';
    /** The app whose sets {@link references} are about: a pair's base, else the package itself. */
    app: string;
    appLabel?: string;
    /** A pair that is already disabled: nothing of it is in force, and nothing is listed. */
    packageDisabled?: true;
    /** A pair's adjusted cells in force, tightenings first. */
    adjustments: CensusAdjustment[];
    counts: {
        tightenings: number;
        widenings: number;
        /** Adjusted cells that change nothing in force (equal to the app's value, orphaned, unreadable), or go with the pair's own object or field. */
        otherAdjustments: number;
        /** Fields the pair adds through its object extensions. */
        customFields: number;
    };
    references: CensusReference[];
}

const DIRECTION: Partial<Record<AccessAdjustmentFinding['class'], CensusDirection>> = {
    in_force_narrower_than_app: 'tightening',
    in_force_wider_than_app: 'widening',
};

/** `{ name, package? }` or a bare name, as a set reference is written. */
function setRef(entry: unknown): { name: string; package?: string } | undefined {
    if (typeof entry === 'string' && entry !== '') return { name: entry };
    if (isBag(entry) && typeof entry.name === 'string' && entry.name !== '') {
        return typeof entry.package === 'string' && entry.package !== '' ? { name: entry.name, package: entry.package } : { name: entry.name };
    }
    return undefined;
}

/**
 * The census, pure over the registry. `undefined` when no package of `id` is
 * installed. Throws when a registry read throws.
 */
export function collectPackageAccessCensus(registry: CensusRegistry, id: string): PackageAccessCensus | undefined {
    if (registry.getPackage?.(id) === undefined) return undefined;
    const base = customizationBasePackageId(id);
    const app = base ?? id;
    const appManifest = registry.getPackage?.(app)?.manifest;
    const appLabel = isBag(appManifest) && typeof appManifest.name === 'string' && appManifest.name !== '' ? appManifest.name : undefined;

    const permissions = (registry.listItems('permission') ?? []).filter(isBag);
    const positions = (registry.listItems('position') ?? []).filter(isBag);
    const setLabel = (name: string, pkg?: string) =>
        labelOf(permissions.find((s) => s.name === name && (pkg === undefined || s._packageId === pkg)));
    const objectLabel = (name: string) => labelOf(registry.getObject?.(name));

    const answer: PackageAccessCensus = {
        package: id,
        kind: base === null ? 'package' : 'pair',
        app,
        ...(appLabel !== undefined ? { appLabel } : {}),
        adjustments: [],
        counts: { tightenings: 0, widenings: 0, otherAdjustments: 0, customFields: 0 },
        references: [],
    };

    // ── a pair: its adjusted cells, against the app as installed ─────────────
    if (base !== null) {
        if (registry.isPackageDisabled?.(id) === true) {
            answer.packageDisabled = true;
        } else {
            const rows = readAccessAdjustmentRows(registry, [base]).filter((row) => row.pair === id);
            // Judged as the objects stand without the pair: what a cell returns to when it goes.
            const side = appAccessSideOf(appManifest, fieldsBesideApp(registry, base, new Map([[id, undefined]])));
            const findings = classifyAccessAdjustments(rows, { current: () => side }).sort(compareAccessAdjustmentFindings);
            // An object the pair owns (its `own` layer) goes with the pair, and its cells with it.
            const goesWithPair = (object: string) =>
                (registry.getObjectContributors?.(object) ?? []).some((layer) => layer.ownership === 'own' && layer.packageId === id);
            for (const f of findings) {
                const [section, target] = f.cell?.split('.') ?? [];
                const ofObject = (section === 'objects' || section === 'fields') && target ? target : undefined;
                const direction = ofObject !== undefined && goesWithPair(ofObject) ? undefined : DIRECTION[f.class];
                if (direction === undefined) {
                    answer.counts.otherAdjustments += 1;
                    continue;
                }
                answer.counts[direction === 'tightening' ? 'tightenings' : 'widenings'] += 1;
                const entry: CensusAdjustment = { direction, type: f.type, name: f.name };
                const label = f.type === OBJECT_EXTENSION_TYPE
                    ? objectLabel(f.name)
                    : f.type === POSITION_EXTENSION_TYPE
                        ? labelOf(side.positions.get(f.name))
                        : labelOf(side.permissionSets.get(f.name));
                if (label !== undefined) entry.label = label;
                if (f.cell !== undefined) {
                    entry.cell = f.cell;
                    if (ofObject !== undefined) {
                        // `objects.OBJECT.CELL`, `fields.OBJECT.FIELD.CELL`: the object comes second.
                        entry.object = ofObject;
                        const ol = objectLabel(ofObject);
                        if (ol !== undefined) entry.objectLabel = ol;
                    } else if ((section === 'addSets' || section === 'removeSets') && target) {
                        const set = f.cell.slice(section.length + 1);
                        entry.set = set;
                        const sl = setLabel(set);
                        if (sl !== undefined) entry.setLabel = sl;
                    }
                }
                if ('value' in f) entry.value = f.value;
                if ('appValue' in f) entry.appValue = f.appValue;
                answer.adjustments.push(entry);
            }
            // Tightenings first (the fail-open half, R8), each half in the findings' listing order.
            answer.adjustments.sort((a, b) => (a.direction === b.direction ? 0 : a.direction === 'tightening' ? -1 : 1));
            for (const extension of registry.getObjectExtensionsOf?.(id) ?? []) {
                if (isBag(extension) && isBag(extension.fields)) answer.counts.customFields += Object.keys(extension.fields).length;
            }
        }
    }

    // ── the app's sets, named from outside the app and its pair ──────────────
    const pair = base === null ? `${app}.custom` : id;
    const inside = (pkg: unknown) => pkg === app || pkg === pair;
    const appSets = new Set(permissions.filter((s) => s._packageId === app && typeof s.name === 'string').map((s) => s.name as string));
    const heldElsewhere = (name: string) => permissions.some((s) => s.name === name && !inside(s._packageId));
    const namesAppSet = (ref: { name: string; package?: string }) =>
        appSets.has(ref.name) && (ref.package !== undefined ? ref.package === app : !heldElsewhere(ref.name));
    const positionLabel = (name: string) => labelOf(positions.find((p) => p.name === name));

    for (const row of registry.listItems(POSITION_EXTENSION_TYPE) ?? []) {
        if (!isBag(row) || inside(row._packageId) || typeof row.name !== 'string') continue;
        for (const entry of Array.isArray(row.addSets) ? row.addSets : []) {
            const ref = setRef(entry);
            if (!ref || !namesAppSet(ref)) continue;
            const pl = positionLabel(row.name);
            const sl = setLabel(ref.name, app);
            answer.references.push({
                via: POSITION_EXTENSION_TYPE, position: row.name, ...(pl !== undefined ? { positionLabel: pl } : {}),
                ...(typeof row._packageId === 'string' ? { package: row._packageId } : {}),
                set: ref.name, ...(sl !== undefined ? { setLabel: sl } : {}),
            });
        }
    }
    for (const position of positions) {
        if (inside(position._packageId) || typeof position.name !== 'string') continue;
        for (const entry of Array.isArray(position.permissionSets) ? position.permissionSets : []) {
            const ref = setRef(entry);
            if (!ref || !namesAppSet(ref)) continue;
            const pl = labelOf(position);
            const sl = setLabel(ref.name, app);
            answer.references.push({
                via: 'position', position: position.name, ...(pl !== undefined ? { positionLabel: pl } : {}),
                ...(typeof position._packageId === 'string' ? { package: position._packageId } : {}),
                set: ref.name, ...(sl !== undefined ? { setLabel: sl } : {}),
            });
        }
    }
    answer.references.sort((a, b) => a.position.localeCompare(b.position) || a.set.localeCompare(b.set) || a.via.localeCompare(b.via));
    return answer;
}

const unavailable = (deps: DomainHandlerDeps, message: string): HttpDispatcherResult =>
    ({ handled: true, response: deps.error(message, 503, { code: 'SERVICE_UNAVAILABLE' }) });

/** Does this request belong to the door? Any method under the segment (the arm refuses all but GET). */
export function isPackageAccessCensusRequest(parts: readonly string[]): boolean {
    return parts[0] === PACKAGE_ACCESS_CENSUS_SEGMENT;
}

/** `GET /security/package-access-census?package=ID`. */
export async function handlePackageAccessCensusRequest(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    method: string,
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
    if (!verdict.allowed) {
        return { handled: true, response: deps.error('Reading what disabling or uninstalling a package does to access requires the `manage_metadata` capability.', 403) };
    }
    const walled = walledCatalogWriteVerdict({
        type: POSITION_EXTENSION_TYPE,
        tenancyPosture: await readEffectiveTenancyPosture(deps, context),
        isSystem: ec?.isSystem === true,
        callerPosture: ec?.posture,
    });
    if (!walled.allowed) return { handled: true, response: deps.error(walled.message, 403) };

    try {
        // ── shape: path, method, query ──────────────────────────────────────
        if (parts.length !== 1 || method !== 'GET') {
            return { handled: true, response: deps.error('Path must be GET /security/package-access-census?package=ID', 400, { code: 'VALIDATION_ERROR' }) };
        }
        const unknownQuery = unknownQueryParamRefusalMessage(query, PACKAGE_ACCESS_CENSUS_QUERY_PARAMS);
        if (unknownQuery !== undefined) {
            return { handled: true, response: deps.error(unknownQuery, 400, { code: 'VALIDATION_ERROR' }) };
        }
        const id = isBag(query) ? query.package : undefined;
        if (typeof id !== 'string' || id.trim() === '') {
            return { handled: true, response: deps.error('Name the package: `?package=ID`.', 400, { code: 'VALIDATION_ERROR' }) };
        }

        // ── the registry ────────────────────────────────────────────────────
        if (!context.environmentId) {
            const def = deps.getDefaultEnvironmentId();
            if (def) context.environmentId = def;
        }
        const ql: any = (await deps.resolveProjectKernelObjectQL(context))
            ?? await deps.getObjectQL(context, context.environmentId);
        const registry: CensusRegistry | undefined = ql?.registry;
        if (!registry || typeof registry.listItems !== 'function' || typeof registry.getPackage !== 'function') {
            return unavailable(deps, 'No data engine is bound to this deployment, so what a package holds cannot be read.');
        }

        let answer: PackageAccessCensus | undefined;
        try {
            answer = collectPackageAccessCensus(registry, id);
        } catch (err: any) {
            return unavailable(
                deps,
                `Cannot read the package's access adjustments (${err?.message ?? String(err)}). Refusing rather than answering from a read that did not happen.`,
            );
        }
        if (answer === undefined) {
            return { handled: true, response: deps.error(`Package '${id}' is not installed.`, 404) };
        }
        return { handled: true, response: deps.success(answer) };
    } catch (err: any) {
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
