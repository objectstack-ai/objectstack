// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46003] What the action door asks the protocol's merged `object` and
 * `action` listings for, so that a press costs the same in a small app and in
 * a large one.
 *
 * The door judges two things over those listings before an action runs: who
 * holds the routed name (`bareRouteHolderRefusal`,
 * `resolveAddressedRouteActionDeclaration`) and who else owns the handler the
 * dispatch reaches (`actionHandlerOwnerRefusal`). It read the whole listings,
 * and the protocol works out the provenance, the lock and the redaction of
 * every item it lists. Both judgements need the items of a few names:
 *
 *  - the holder of a routed name is an item of that name, or is embedded in the
 *    routed object or in an object named by the object-less key. Those names
 *    are known before the read, and the listing takes `names`;
 *  - an owner of a handler may have any name, so its name is known only from
 *    the merged listing. The reader hands the protocol a function that picks
 *    the names (`namesOf`), and the protocol works out those items alone.
 *
 * Every item of a kept name is kept, whichever package holds it, so a second
 * holder is still found. Nothing is kept between two presses. A protocol that
 * knows neither narrowing answers the whole listing, and the door's own tests
 * pick the same rows from it.
 */

import { GLOBAL_ACTION_OBJECT_KEY, resolveActionHandlerKeys } from '@objectstack/objectql';

/** The names of the objects whose embedded actions a route of `objectName` can reach. */
export function routedObjectNames(objectName: string): readonly string[] {
    return [...new Set([objectName, GLOBAL_ACTION_OBJECT_KEY, '*'])];
}

/** Picks, from a type's merged items, the names to keep. */
type NamesOf = (merged: readonly unknown[]) => ReadonlySet<string>;

const actionsIn = (object: any): any[] => (Array.isArray(object?.actions) ? object.actions : []);

/**
 * The items `actionHandlerOwnerRefusal` can judge for the handler `entry`
 * (`OBJECT:KEY`): the declarations one of whose handler keys is the entry's,
 * and every other declaration of such a name. The second half is read too:
 * whether a bare call of the owner's name is refused turns on who else
 * declares that name, whatever handler that one names.
 *
 * `held` are the declarations the engine holds in memory; a name found there
 * is kept in the listings as well.
 */
export function handlerOwnerNames(entry: string, held: { objects: readonly any[]; actions: readonly any[] }): {
    actions: NamesOf;
    objects: NamesOf;
    /** Did the `actions` listing name an owner that the `objects` listing was not asked for? */
    objectsMissedAName(): boolean;
} {
    const names = new Set<string>();
    const add = (action: any): void => {
        if (typeof action?.name !== 'string') return;
        if (resolveActionHandlerKeys(action).some((key) => entry.endsWith(`:${key}`))) names.add(action.name);
    };
    for (const object of held.objects) actionsIn(object).forEach(add);
    held.actions.forEach(add);
    let askedOfObjects: number | undefined;
    return {
        actions: (merged) => {
            merged.forEach(add);
            return names;
        },
        objects: (merged) => {
            for (const object of merged) actionsIn(object).forEach(add);
            askedOfObjects = names.size;
            return new Set(merged
                .filter((object) => actionsIn(object).some((action) => names.has(action?.name)))
                .map((object) => (object as { name?: unknown }).name)
                .filter((name): name is string => typeof name === 'string'));
        },
        objectsMissedAName: () => askedOfObjects !== undefined && names.size > askedOfObjects,
    };
}
