// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42515, ruling 7968260606] The whole-package check of an organization
 * customization package's install
 * (`MarketplaceInstallLocalPlugin.installOrganizationCustomization`): every
 * object extension, permission set, position, view and translation of the file is asked of
 * the save door before the first one is written, so the install writes all of
 * them or none, and one answer names everything that stands in its way.
 *
 * Before it, the items were saved one by one and the first refusal ended the
 * install: the sets before it stayed published, and an administrator met the
 * next problem only on the next try.
 *
 *  - The judge is the save door itself, stopped at its write
 *    (`@objectstack/metadata-protocol`'s `judgeMetaItemSave`). ⛔ No check of a
 *    part of its refusals stands here.
 *  - [#44447] A permission set or a view may name a field an object extension
 *    of the same file adds, so the judge is told the file's extensions before
 *    the item. ⛔ Nothing but the extensions: told an earlier position or view,
 *    the judge leaves some refusals to the write, and this install takes back
 *    nothing it has written.
 *  - [#45229] An object extension is judged with every other extension of the
 *    file in place ({@link requestObjectExtensionsOf}), the later ones too: a
 *    roll-up on one object may read a field the file adds to the other. The
 *    writes state the same.
 *  - A grant on an object this environment does not have is accepted when a
 *    permission set the PLATFORM ships here grants on it too
 *    ({@link platformGrantObjects}): a copy of `member_default` carries the
 *    platform's own grants on objects of optional services, and those grants
 *    are in force here already.
 *  - [#43814] One more such grant is accepted, by the save door's own rule
 *    and by nothing this check hands it: a grant on an object that the
 *    published permission set of the same name, in this environment's
 *    organization customization package, already grants on
 *    (`unknownGrantObjectSaveRefusal`,
 *    `packages/metadata-protocol/src/protocol-save-door-refusals.ts`). An
 *    object whose app was uninstalled since is the case: the set kept its
 *    grant, so the file's set of that name may grant on it, with the access
 *    the file gives. The install answers there as a save of that set does
 *    (`packages/qa/dogfood/test/organization-customization-held-grant-43814.dogfood.test.ts`).
 *  - Any other grant on a missing object is refused.
 */

import { permissionSetHolderIsPlatform, securityCatalogReaderOf } from '@objectstack/core';
import { judgeMetaItemSave, type ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { ORGANIZATION_CUSTOMIZATION_METADATA_TYPES } from '@objectstack/spec/kernel';
import { resolveThrownHttpError } from '@objectstack/types';
import type { PairInstallItem } from './marketplace-install-local-customization-pair.js';
import { replacesLiveFields } from './marketplace-install-local-pair-check.js';

/**
 * The order the install writes the types in: object extensions first, because
 * a permission set and a view may name a field one adds; permission sets
 * before the positions that may name them (both load at the same order); then
 * views, and translations last, which name what all of them hold. Keyed by the package's own type list, so a type added there does not
 * build here without a place.
 */
const WRITE_RANK: Readonly<Record<(typeof ORGANIZATION_CUSTOMIZATION_METADATA_TYPES)[number], number>> =
    { object_extension: 0, permission: 1, position: 2, view: 3, translation: 4 };

/** `items`, all of the package's types, in the order the install checks and writes them. */
export function inOrganizationWriteOrder(items: readonly PairInstallItem[]): PairInstallItem[] {
    const rank = (item: PairInstallItem): number => WRITE_RANK[item.type as keyof typeof WRITE_RANK];
    return [...items].sort((a, b) => rank(a) - rank(b));
}

/**
 * `items` with each language's translation split into the items Studio stores
 * a rename under, one per object: `<object>_fields_<locale>`
 * (`fieldTranslationName`, `ui/packages/app-shell/src/views/metadata-admin/inspectors/fieldDisplayTranslation.tsx`).
 * The export's bundles carry no item names. Written under a name of the
 * package's own, the file's texts would lose to a rename held here, because
 * stored translations merge in the order of their names and `sys_…` is later;
 * under Studio's name they replace it, as the file's object extension
 * replaces the held one ({@link replacedTranslationTexts} names what that
 * takes away). The item's other keys stay beside each object, so a key the
 * save door refuses, `overrides`, is refused here too and never dropped. Asked
 * after the type gate, so the two objects are all a translation carries.
 */
export function withTranslationsNamedAsStudioDoes(items: readonly PairInstallItem[]): PairInstallItem[] {
    return items.flatMap((entry) => {
        const { locale, objects } = entry.item;
        if (entry.type !== 'translation' || typeof locale !== 'string' || !isRecord(objects)) return [entry];
        if (Object.keys(objects).length === 0) return entry.item.overrides === undefined ? [] : [entry];
        return Object.entries(objects).map(([object, node]) => {
            const name = `${object}_fields_${locale.toLowerCase().replace(/-/g, '_')}`;
            return { ...entry, name, path: `${entry.path}.objects.${object}`, item: { ...entry.item, name, objects: { [object]: node } } };
        });
    });
}

/** One text a held translation gives that the file's item of its name does not. */
export interface ReplacedTranslationText {
    /** Its path under `objects`: `sys_user.fields.email.label`. */
    readonly key: string;
    /** The text it has here now. */
    readonly held: string;
}

/** The texts an install takes away with one translation item. */
export interface ReplacedTranslationTexts {
    readonly type: 'translation';
    readonly name: string;
    readonly locale: string;
    readonly removed: readonly ReplacedTranslationText[];
}

/** The texts of `node`, each under its dotted path. */
function textsOf(node: unknown, path: readonly string[] = []): ReplacedTranslationText[] {
    if (typeof node === 'string') return [{ key: path.join('.'), held: node }];
    return isRecord(node) ? Object.entries(node).flatMap(([key, value]) => textsOf(value, [...path, key])) : [];
}

/**
 * The texts an install of `items` takes away: those a translation of `held`,
 * the package's published ones, gives and the file's item of the same name
 * does not. The file's item is saved whole over the held one, so they are gone,
 * and the answer names them as it names a removed field. A text the file words
 * another way is the file's to change, and an item the file does not write is
 * kept: neither is named. Pure.
 */
export function replacedTranslationTexts(items: readonly PairInstallItem[], held: readonly unknown[]): ReplacedTranslationTexts[] {
    return items.flatMap(({ type, name, item }) => {
        const row = type === 'translation' ? held.find((candidate) => isRecord(candidate) && candidate.name === name) : undefined;
        if (!isRecord(row)) return [];
        const kept = new Set(row.locale === item.locale ? textsOf(item.objects).map(({ key }) => key) : []);
        const removed = textsOf(row.objects).filter(({ key }) => !kept.has(key));
        return removed.length > 0 ? [{ type: 'translation' as const, name, locale: String(row.locale), removed }] : [];
    });
}

/** The sentences naming every text taken away, for the door's log line and answer note. */
export function replacedTranslationTextsSentence(packageId: string, replaced: readonly ReplacedTranslationTexts[]): string {
    const listed = replaced.map(({ name, removed }) => `translation '${name}' (${removed.map(({ key, held }) => `${key} '${held}'`).join(', ')})`);
    return `The install removes ${replaced.reduce((count, { removed }) => count + removed.length, 0)} translated text(s) '${packageId}' held here `
        + `that its file does not carry: ${listed.join('; ')}. The package's item is saved whole over the one held here, so readers of `
        + 'the language see what another translation gives, or the text itself. Save a text again to have it back.';
}

/** The two answer keys that name `replaced`; none when there is nothing to name. */
export function replacedTranslationTextsAnswer(
    packageId: string,
    replaced: readonly ReplacedTranslationTexts[],
): { replacedTexts?: readonly ReplacedTranslationTexts[]; replacedTextsNote?: string } {
    return replaced.length > 0
        ? { replacedTexts: replaced, replacedTextsNote: replacedTranslationTextsSentence(packageId, replaced) }
        : {};
}

/** The bodies of the file's object extensions, as the check and each write state them to the save door. */
export function requestObjectExtensionsOf(items: readonly PairInstallItem[]): unknown[] {
    return items.filter((item) => item.type === 'object_extension').map((item) => item.item);
}

/** One item the install would be refused at, as `details.refused[]` carries it. */
export interface OrganizationItemRefusal {
    type: string;
    name: string;
    /** Where the item stands in the file. */
    path: string;
    /** The save door's own code. */
    code: string;
    /** The save door's own sentence. */
    message: string;
    /** For a permission set: every object it grants on that this environment does not have. */
    missingObjects?: string[];
}

/** A refused item, and whether its missing objects are all that is wrong with it as far as the save says. */
export interface RefusedOrganizationItem {
    refusal: OrganizationItemRefusal;
    missingObjectsAlone: boolean;
}

export type OrganizationCustomizationCheck =
    /** Every item would be saved; the saves state `inheritedGrantObjects`, as the check did, and take `replacedTexts` away. */
    | { outcome: 'clean'; inheritedGrantObjects: readonly string[]; replacedTexts: readonly ReplacedTranslationTexts[] }
    | { outcome: 'refused'; refused: RefusedOrganizationItem[] }
    /** The check itself failed (a store that cannot be read): nothing is known about the file. */
    | { outcome: 'failed'; error: unknown };

/** The registry read {@link platformGrantObjects} makes: an item as its package ships it. */
interface ShippedItemRegistry {
    getArtifactItem?(type: string, name: string, currentPackageId?: string): unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Every object a permission set of the platform grants on, on `engine`: the
 * sets the security catalog lists whose holder is a package of the platform's
 * own namespace, each read as that package SHIPS it.
 *
 * ⛔ Nothing made in this environment adds a name. A set authored here names no
 * package, and `permissionSetHolderIsPlatform` answers `true` for that, so the
 * package id is asked for first; an adjustment or a stored edit of a platform
 * set shows in the catalog's definition, so the grants are read off the
 * shipped body instead. ⛔ Nor is this the platform's closed list of object
 * names: a name is accepted because a set here grants on it, never because the
 * platform could.
 *
 * Empty with no catalog bound to the engine (no security plugin): nothing
 * extra is accepted.
 */
export async function platformGrantObjects(engine: unknown): Promise<string[]> {
    const registry = (engine as { registry?: ShippedItemRegistry } | null | undefined)?.registry;
    const reader = securityCatalogReaderOf(engine);
    if (reader === undefined || typeof registry?.getArtifactItem !== 'function') return [];
    const objects = new Set<string>();
    for (const { name, packageId } of await reader.list('permission')) {
        if (typeof packageId !== 'string' || packageId === '' || packageId === 'sys_metadata') continue;
        if (!permissionSetHolderIsPlatform(engine, packageId)) continue;
        const shipped = registry.getArtifactItem('permission', name, packageId);
        // The read prefers `packageId`'s item and may answer another's.
        if (!isRecord(shipped) || shipped._packageId !== packageId || !isRecord(shipped.objects)) continue;
        for (const object of Object.keys(shipped.objects)) if (object !== '*') objects.add(object);
    }
    return [...objects];
}

/**
 * Ask the save door about every item, in the order the install writes them,
 * and write none. `refusalText` is the door's own reading of a refusal's
 * sentence, so an item is told here what its save would be told.
 */
export async function checkOrganizationCustomizationItems(args: {
    protocol: ObjectStackProtocolImplementation;
    engine: unknown;
    packageId: string;
    items: readonly PairInstallItem[];
    actor: string | null;
    refusalText: (error: unknown, resolved: { status: number }, fallback: string) => string;
}): Promise<OrganizationCustomizationCheck> {
    const { protocol, engine, packageId, items, actor, refusalText } = args;
    try {
        const inheritedGrantObjects = await platformGrantObjects(engine);
        const requestObjectExtensions = requestObjectExtensionsOf(items);
        const refused: RefusedOrganizationItem[] = [];
        for (const [at, { type, name, path, item }] of items.entries()) {
            const verdict = await judgeMetaItemSave(protocol, {
                type, name, item, mode: 'publish', packageId, inheritedGrantObjects, requestObjectExtensions,
                ...replacesLiveFields(type), ...(actor ? { actor } : {}),
            }, items.slice(0, at).filter((earlier) => earlier.type === 'object_extension'));
            if (verdict.accepted) continue;
            const resolved = resolveThrownHttpError(verdict.error, 500);
            // No verdict on the item: the file is not judged by halves.
            if (resolved.status >= 500) return { outcome: 'failed', error: verdict.error };
            const missing = verdict.missingGrantObjects;
            refused.push({
                missingObjectsAlone: verdict.missingGrantObjectsAlone,
                refusal: {
                    type,
                    name,
                    path,
                    code: resolved.code,
                    message: refusalText(verdict.error, resolved, `${type} '${name}' cannot be saved here`),
                    ...(missing.length > 0 ? { missingObjects: [...missing] } : {}),
                },
            });
        }
        if (refused.length > 0) return { outcome: 'refused', refused };
        // Read before the first write, which replaces them.
        const held = items.some(({ type }) => type === 'translation')
            ? (await protocol.getMetaItems({ type: 'translation', packageId })).items : [];
        return { outcome: 'clean', inheritedGrantObjects, replacedTexts: replacedTranslationTexts(items, held) };
    } catch (error) {
        return { outcome: 'failed', error };
    }
}

/**
 * What a refused or failed check left here. The ensure door runs before the
 * check, because the save door judges an item against its package, so a
 * deployment that had no such package now holds an empty one.
 */
export function nothingWrittenSentence(packageCreated: boolean): string {
    return packageCreated
        ? 'No object extension, permission set, position, view or translation was written. The organization customization package did not exist here, so it was '
            + 'created and is empty; it stays (it is never uninstalled), and installing again writes into it.'
        : 'Nothing was installed or written.';
}

const missingSentence = (refusal: OrganizationItemRefusal): string =>
    `${refusal.type} '${refusal.name}' grants on ${refusal.missingObjects!.length > 1 ? 'objects' : 'an object'} this environment does not have: `
    + `${refusal.missingObjects!.join(', ')}`;

/** One refused item in the answer's sentence: its missing objects, its own refusal, or both. */
function itemSentence({ refusal, missingObjectsAlone }: RefusedOrganizationItem): string {
    if (missingObjectsAlone) return missingSentence(refusal);
    const own = `${refusal.type} '${refusal.name}': ${refusal.message.replace(/[.\s]+$/, '')}`;
    return refusal.missingObjects === undefined ? own : `${own}. Also, ${missingSentence(refusal)}`;
}

/**
 * The body of the `422 INVALID_METADATA` a refused check answers. Its message
 * names every refused item, not the first few: whoever installs a package
 * reads the message, and corrects the file once.
 */
export function organizationCheckRefusalBody(args: {
    packageId: string;
    itemCount: number;
    refused: readonly RefusedOrganizationItem[];
    packageCreated: boolean;
}) {
    const { packageId, itemCount, refused, packageCreated } = args;
    const lacksObjects = refused.some(({ refusal }) => refusal.missingObjects !== undefined);
    const otherwise = refused.some(({ missingObjectsAlone }) => !missingObjectsAlone);
    const waysOut = [
        ...(lacksObjects
            ? ['Install the app the missing objects belong to and install this package again, or take the named permission sets, '
                + 'or their grants on those objects, out of the file.']
            : []),
        ...(otherwise
            ? [`Correct ${lacksObjects ? 'the other named problems' : 'the named items'} in the file, or take those items out of it, and install again.`]
            : []),
    ].join(' ');
    return {
        success: false,
        error: {
            code: 'INVALID_METADATA',
            message: `Package '${packageId}' was not installed: ${refused.length} of its ${itemCount} item${itemCount > 1 ? 's' : ''} `
                + `cannot be saved here. ${refused.map(itemSentence).join('. ')}. ${nothingWrittenSentence(packageCreated)} ${waysOut}`,
            details: { refused: refused.map(({ refusal }) => refusal) },
        },
    };
}
