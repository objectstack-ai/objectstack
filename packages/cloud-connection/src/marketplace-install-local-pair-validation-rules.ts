// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling 7411414171 (B)] Step 1c-pair-rules of
 * `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`): every validation rule the
 * artifact's `.custom` packages add to another package's object, through their
 * `objectExtensions`, is asked of `@objectstack/metadata-protocol`'s
 * `judgePairValidationRuleNames`, the save door's judge. A rule whose name a
 * package ships for that object, or whose name does not end in `__c`, refuses
 * the install before anything is written, as its sibling steps (the `__c`
 * field reservation, the arrangement) refuse theirs.
 *
 * Without this step the judge was asked only once each item reached the save
 * door, item by item, after the pair was ensured: a pair that already existed
 * kept the items written before the refused one.
 *
 * "A package rule" is read as the save door reads it (`packageRuleHolders`):
 * the rules every other contributor of the object ships, `.custom` packages
 * left out, from the registry, and from the packages this act delivers
 * itself. An object counts as the package's own when the package declares it
 * here or the registry names it the owner.
 *
 * Pure: it reads what it is handed and writes nothing.
 */

import {
    judgePairValidationRuleNames,
    packageRuleHolders,
    type PairValidationRuleNameRefusal,
} from '@objectstack/metadata-protocol';
import type { DeliveredPackageBody } from './marketplace-install-local-arrangement.js';

/** The registry, as far as this step reads it. */
export interface PairRuleInstallRegistry {
    getObjectContributors?(name: string): Array<{ packageId: string; ownership: string; definition?: unknown }>;
    getObjectOwner?(fqn: string): { packageId?: string } | undefined;
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** The objects a body declares, list or map form, each with its rules. */
function declaredObjects(body: Record<string, any>): Array<{ name: string; validations?: unknown }> {
    const objects = body.objects;
    const list: unknown[] = Array.isArray(objects)
        ? objects
        : isPlainObject(objects) ? Object.entries(objects).map(([name, o]) => (isPlainObject(o) ? { name, ...o } : o)) : [];
    return list.flatMap((o) => (isPlainObject(o) && typeof o.name === 'string' ? [o as { name: string; validations?: unknown }] : []));
}

/**
 * Every rule name the delivered `bodies` write that the judge refuses, judged
 * against `registry` (absent: only the delivered packages' rules are known),
 * in delivery order. Empty when no body is a `.custom` package's with
 * `objectExtensions`.
 */
export function installPairValidationRuleNameRefusals(
    bodies: readonly DeliveredPackageBody[],
    registry: PairRuleInstallRegistry | undefined,
): PairValidationRuleNameRefusal[] {
    if (!bodies.some(({ body }) => Array.isArray(body.objectExtensions))) return [];
    // What this act delivers, as contributors: each package's own objects and its extensions.
    const delivered: Array<{ packageId: string; ownership: string; object: string; definition: unknown }> = [];
    for (const { id, body } of bodies) {
        if (typeof id !== 'string' || id === '') continue;
        for (const object of declaredObjects(body)) {
            delivered.push({ packageId: id, ownership: 'own', object: object.name, definition: object });
        }
        for (const extension of Array.isArray(body.objectExtensions) ? body.objectExtensions : []) {
            if (isPlainObject(extension) && typeof extension.extend === 'string') {
                delivered.push({ packageId: id, ownership: 'extend', object: extension.extend, definition: extension });
            }
        }
    }
    const contributorsOf = (object: string) => [
        ...delivered.filter((c) => c.object === object),
        ...(registry?.getObjectContributors?.(object) ?? []),
    ];
    return bodies.flatMap(({ id, body }) => {
        if (typeof id !== 'string') return [];
        return judgePairValidationRuleNames({
            packageId: id,
            objectExtensions: body.objectExtensions,
            packageRulesOf: (object) => packageRuleHolders(contributorsOf(object), id),
            ownsObject: (object) => delivered.some((c) => c.packageId === id && c.ownership === 'own' && c.object === object)
                || registry?.getObjectOwner?.(object)?.packageId === id,
        });
    });
}
