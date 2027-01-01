// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * THE body of every package answer.
 *
 * A package is a container: its manifest holds items of most metadata types,
 * and each type has its own reading rules. This module states the one rule a
 * package answer follows, whichever door gives it (`/packages`, its verbs and
 * its exports, `/meta/package` in each of its forms, the MCP metadata reads):
 * an item inside a package is served as its own type's door serves it to the
 * same caller.
 *
 *  1. **Credentials** — the type `package`'s read-path redactor
 *     (`@objectstack/spec/kernel`), for every caller, an administrator and the
 *     system included.
 *  2. **The type-level read admission** — a collection whose type the caller
 *     may not read (`metaTypeReadRefusal`) is left out whole.
 *  3. **The per-caller item gate** (`createMetaItemReadGate`) — an item the
 *     caller may not open is left out, one served in part is served in part.
 *     Under the policy of the doors that serve STORED versions: a package holds
 *     what was stored, so no item and no app entry is withheld because it
 *     requires a service this deployment lacks, and whoever may write packages
 *     reads an app whole. For anyone else the dataset arm of the app gate
 *     (`./meta-app-nav-dataset-admission.ts`) still asks this deployment's
 *     services which parts of a dashboard or a report count.
 *
 * ⛔ No rule about one type stands here: a type's rule is added to its own
 * gate or its own redactor and reaches every package answer from there.
 *
 * WHO may read a package at all is not decided here either: each door refuses
 * before it reads.
 */

import { metaWriteCapabilityVerdict } from '@objectstack/metadata-core';
import { getMetadataTypeRedactor, restoreWithheldPackageValues } from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import type {
    MetaItemReadGateSources,
    MetaItemReadVerdict,
    MetaReadGateCaller,
    MetaReadGatePolicy,
    MetaTypeReadRefusal,
} from './meta-item-read-gate.js';

type Dict = Record<string, unknown>;

const isDict = (value: unknown): value is Dict => !!value && typeof value === 'object' && !Array.isArray(value);

/** The item rules this module applies, handed in by the module that owns them. */
export interface PackageAnswerRules {
    typeReadRefusal(method: unknown, type: unknown, caller: unknown): MetaTypeReadRefusal | undefined;
    itemReadGate(
        sources: MetaItemReadGateSources,
        metaType: string,
        name: string,
        documents: readonly any[],
        policy: MetaReadGatePolicy,
    ): (document: any) => Promise<MetaItemReadVerdict>;
    policy: MetaReadGatePolicy;
}

/**
 * What of a package an answer carries: an installed package (a registry
 * record, or its manifest), or an assembled `export`, whose items were already
 * read through their own served read and whose envelope has keys an installed
 * manifest does not. An export is a package on its way to another environment,
 * so it carries its starting data to the callers the type `seed` is served to,
 * and names what it leaves out, whole items and parts of items alike
 * (`PackageExportManifestSchema`, `leftOut`).
 */
export type PackageAnswerForm = 'package' | 'export';

/**
 * The keys an assembled export answers by its own contract, not as the manifest's.
 * `i18n` is a stack-definition key an install reads (carried by `readDeclaredManifestKeys`),
 * not a field of the `package` metadata type, so it is kept past the `package` redactor here
 * rather than dropped as an unmodelled key.
 */
const EXPORT_OWN_KEYS = ['label', 'withheldMaps', 'leftOut', 'viewItems', 'data', 'i18n'] as const;

/** The collections of a manifest whose key is not in `PLURAL_TO_SINGULAR`, and the type each holds. */
const FURTHER_COLLECTIONS: Readonly<Record<string, string>> = {
    objectExtensions: 'object_extension',
    picklistExtensions: 'picklist_extension',
    viewItems: 'view',
};

function redactPackage(body: Dict, form: PackageAnswerForm): Dict {
    const redactor = getMetadataTypeRedactor('package');
    if (!redactor) throw new Error('No redactor is registered for the type `package`, so no package is served.');
    if (form === 'package') return redactor(body).item;
    const rest: Dict = { ...body };
    const own: Dict = {};
    for (const key of EXPORT_OWN_KEYS) {
        if (rest[key] === undefined) continue;
        own[key] = rest[key];
        delete rest[key];
    }
    return { ...redactor(rest).item, ...own };
}

/**
 * One request's sources: the caller, the security service and each list are
 * read once however many packages are answered. The dataset arm's own reads
 * (`navDatasetReads`) are not memoized here: it asks them once per package
 * whose apps hold a dashboard or a report entry, and once more where the
 * package's navigation contributions hold one.
 */
function memoizedSources(sources: MetaItemReadGateSources): MetaItemReadGateSources {
    const lists = new Map<string, ReturnType<MetaItemReadGateSources['listMetaItems']>>();
    let security: ReturnType<MetaItemReadGateSources['resolveSecurityService']> | undefined;
    let caller: Promise<MetaReadGateCaller | undefined> | undefined;
    return {
        ...sources,
        resolveCaller: () => (caller ??= (async () => {
            const resolved = await sources.resolveCaller();
            if (!resolved) return resolved;
            // Whoever may save an item reads what they may save back whole: the save door's own
            // verdict. The system is answered before any gate asks, so it is not told apart here.
            const { allowed } = metaWriteCapabilityVerdict({
                isSystem: false,
                systemPermissions: resolved.systemPermissions,
                operation: 'save',
            });
            return { ...resolved, mayWriteItem: allowed };
        })()),
        resolveSecurityService: () => (security ??= sources.resolveSecurityService()),
        listMetaItems: (type) => {
            if (!lists.has(type)) lists.set(type, sources.listMetaItems(type));
            return lists.get(type);
        },
    };
}

/**
 * Answers packages for ONE request: each installed-package record, manifest or
 * assembled export handed in, as this caller is served it. The input is never
 * changed; a body that is no package shape is answered as `undefined`.
 */
export function packageAnswerOf(
    rules: PackageAnswerRules,
    requestSources: MetaItemReadGateSources,
): <T>(body: T, form?: PackageAnswerForm) => Promise<T> {
    const sources = memoizedSources(requestSources);

    /** `leave` is told how many items of a type this caller is not served. */
    type Leave = (type: string, count: number) => void;
    /**
     * `part` is told each item, or manifest key entry, this caller is served only part of. The gate that served it
     * is what knows: a document it hands back changed is one it withheld from (⛔ never a guess from a missing key).
     * Only an export says so, so no other answer hands one in, and none pays for the comparison.
     */
    type Part = (type: string, name?: unknown) => void;
    /** The app gate rebuilds a menu whether or not it prunes one, so a changed reference alone is no answer. */
    const differs = (served: unknown, asked: unknown): boolean => JSON.stringify(served) !== JSON.stringify(asked);

    const narrowItems = async (type: string, items: unknown, packageId: unknown, leave: Leave, part?: Part): Promise<unknown> => {
        // A doc and a book are judged by the package they belong to, which an
        // item inside its own manifest does not state.
        const stamp = (item: Dict): Dict =>
            typeof packageId === 'string' && item._packageId === undefined ? { ...item, _packageId: packageId } : item;
        const entries: Array<[string, unknown]> = Array.isArray(items)
            ? items.map((item, index) => [String(index), item])
            : Object.entries(items as Dict);
        const judged = entries.filter((entry): entry is [string, Dict] => isDict(entry[1])).map(([, item]) => stamp(item));
        const judge = rules.itemReadGate(sources, type, '', judged, rules.policy);
        const kept: Array<[string, unknown]> = [];
        let changed = false;
        for (const [key, item] of entries) {
            if (!isDict(item)) {
                kept.push([key, item]);
                continue;
            }
            const asked = stamp(item);
            const verdict = await judge(asked);
            if (verdict.kind === 'refuse') {
                changed = true;
                continue;
            }
            if (verdict.document === asked) {
                kept.push([key, item]);
                continue;
            }
            changed = true;
            if (part && differs(verdict.document, asked)) part(type, item.name);
            const document = { ...(verdict.document as Dict) };
            if (asked !== item) delete document._packageId;
            kept.push([key, document]);
        }
        if (!changed) return items;
        leave(type, entries.length - kept.length);
        return Array.isArray(items) ? kept.map(([, item]) => item) : Object.fromEntries(kept);
    };

    /**
     * An export's starting data: a seed its own type's door refuses this caller keeps its address, without its records.
     * A seed whose `records` is not a list is passed on unasked: an export's seeds are assembled with a list there.
     */
    const narrowSeeds = async (seeds: unknown, caller: MetaReadGateCaller | undefined, leave: Leave): Promise<unknown> => {
        if (!Array.isArray(seeds)) return seeds;
        const refusedType = rules.typeReadRefusal('GET', 'seed', caller) !== undefined;
        const judge = rules.itemReadGate(sources, 'seed', '', seeds.filter(isDict), rules.policy);
        return Promise.all(seeds.map(async (seed) => {
            if (!isDict(seed) || !Array.isArray(seed.records) || seed.records.length === 0) return seed;
            const verdict = refusedType ? undefined : await judge(seed);
            if (verdict?.kind === 'serve') return verdict.document;
            leave('seed', 1);
            return { ...seed, records: [] };
        }));
    };

    /**
     * A contribution's entries, pruned as an app's entries are. They are judged with no package beside them, so the
     * dataset arm finds the dashboard or report by its bare name, and keeps the entry where several packages hold it.
     */
    const narrowContributions = async (contributions: unknown, part?: Part): Promise<unknown> => {
        if (!Array.isArray(contributions)) return contributions;
        const apps = contributions.map((entry) => (isDict(entry) && Array.isArray(entry.items) ? { navigation: entry.items } : null));
        const judge = rules.itemReadGate(sources, 'app', '', apps.filter((app) => app !== null), rules.policy);
        return Promise.all(contributions.map(async (entry, index) => {
            const app = apps[index];
            if (!app) return entry;
            const verdict = await judge(app);
            const items = verdict.kind === 'serve' ? verdict.document.navigation : [];
            if (items === app.navigation) return entry;
            if (part && differs(items, app.navigation)) part('navigationContributions');
            return { ...entry, items };
        }));
    };

    const narrowManifest = async (manifest: Dict, caller: MetaReadGateCaller | undefined, leave: Leave, part?: Part): Promise<Dict> => {
        const out: Dict = {};
        for (const [key, value] of Object.entries(manifest)) {
            const type = Object.prototype.hasOwnProperty.call(PLURAL_TO_SINGULAR, key)
                ? PLURAL_TO_SINGULAR[key]
                : Object.prototype.hasOwnProperty.call(FURTHER_COLLECTIONS, key) ? FURTHER_COLLECTIONS[key] : undefined;
            if (type !== undefined && rules.typeReadRefusal('GET', type, caller)) {
                if (value !== null && typeof value === 'object') leave(type, Object.keys(value).length);
                continue;
            }
            if (key === 'data') {
                out[key] = await narrowSeeds(value, caller, leave);
            } else if (key === 'navigationContributions') {
                out[key] = await narrowContributions(value, part);
            } else if (type !== undefined && value !== null && typeof value === 'object') {
                out[key] = await narrowItems(type, value, manifest.id, leave, part);
            } else {
                out[key] = value;
            }
        }
        return out;
    };

    return async <T>(body: T, form: PackageAnswerForm = 'package'): Promise<T> => {
        if (body === undefined || body === null) return body;
        if (!isDict(body)) return undefined as T;
        const served = redactPackage(body, form);
        const caller = await sources.resolveCaller();
        // The system reads every part, without its credentials like everyone.
        if ((caller as { isSystem?: unknown } | undefined)?.isSystem === true) return served as T;
        const left = new Map<string, number>();
        const leave: Leave = (type, count) => {
            if (count > 0) left.set(type, (left.get(type) ?? 0) + count);
        };
        const parts = new Map<string, { count: number; names: string[] }>();
        const part: Part = (type, name) => {
            const entry = parts.get(type) ?? { count: 0, names: [] };
            entry.count += 1;
            if (typeof name === 'string' && name !== '') entry.names.push(name);
            parts.set(type, entry);
        };
        if (isDict(served.manifest)) {
            return { ...served, manifest: await narrowManifest(served.manifest, caller, leave, form === 'export' ? part : undefined) } as T;
        }
        if ('manifest' in served) return served as T;
        const narrowed = await narrowManifest(served, caller, leave, form === 'export' ? part : undefined);
        if (form !== 'export' || (left.size === 0 && parts.size === 0)) return narrowed as T;
        // An export names what it does not carry. An item the caller may not open: the type and the count, never a
        // name. An item in the file without some of its parts: its name too, which the file itself holds, and never
        // what the part is, which the caller may not read.
        const leftOut = [
            ...[...left].map(([type, count]) => ({ type, count, reason: 'not_readable' })),
            ...[...parts].map(([type, { count, names }]) => ({
                type, count, ...(names.length > 0 ? { names } : {}), reason: 'served_in_part',
            })),
        ];
        return { ...narrowed, leftOut: [...(Array.isArray(narrowed.leftOut) ? narrowed.leftOut : []), ...leftOut] } as T;
    };
}

/**
 * The manifest to store when a package answer comes back as a write over the
 * SAME version: `incoming`, keeping the stored value wherever the answer this
 * caller is given withholds one and the author left it as served
 * (`restoreWithheldPackageValues`, `@objectstack/spec/kernel`). Nothing is
 * completed inside a part that answer did not carry. With nothing
 * stored under that id and version the incoming manifest is the author's own.
 */
export async function manifestKeepingWithheld<T extends object>(
    incoming: T,
    stored: unknown,
    answer: (body: Dict) => Promise<Dict>,
): Promise<T> {
    if (!isDict(incoming) || !isDict(stored)) return incoming;
    if (incoming.id !== stored.id || incoming.version !== stored.version) return incoming;
    return restoreWithheldPackageValues(incoming, stored, await answer(stored)) as T;
}
