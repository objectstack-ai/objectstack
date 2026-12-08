// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39708] The `/meta/:type` list's `?object=` and `?id=` filters on every
 * type, ruled per type.
 *
 * The list's closed query set (`META_LIST_QUERY_PARAMS` in
 * `./meta-item-read-gate.ts`) admits `object` and `id` on every type, and the
 * list chain (`createMetaListAnswer`) read `id` only on `app` and `object` only
 * on `view` and `form`. On every other type the name was admitted and never
 * read, so `GET /meta/page?object=lead` or `GET /meta/view?id=x` answered `200`
 * with every item the caller may see: a caller that asked for the items of one
 * object (or for one item) acted on all of them, and nothing told it the filter
 * was dropped. Measured over HTTP on the showcase app, one row per list type:
 * the PR that closed this card carries the table.
 *
 * Each type is now in exactly one of three places:
 *
 *  1. **filtered** — its items bind ONE object, by a key every item of the
 *     type spells the same way ({@link META_LIST_OBJECT_BINDINGS}, plus `view`
 *     and `form`, whose steps the chain keeps): `?object=NAME` keeps the items
 *     bound to that object. An item that binds none is not one of its items.
 *  2. **unruled** — its items reference objects, but not ONE at one key
 *     ({@link META_LIST_OBJECT_FILTER_UNRULED}): what "the items of object X"
 *     means there is a decision this card does not take (a hook names one
 *     object, several, or the `'*'` wildcard; a flow binds its trigger object
 *     inside its start node; a report reaches its object through its dataset,
 *     a read of another item). The parameter is left as it was on these types,
 *     neither read nor refused, until that is ruled.
 *  3. **refused** — every other type: its items bind no object, so no object
 *     could narrow the list. `400 VALIDATION_ERROR`
 *     ({@link metaListFilterNotServedRefusal}), before any read.
 *
 * `?id=` is read on `app` alone (an app's `name`); on every other type it is
 * refused the same way, pointing at `?names=`, the list's by-name filter.
 *
 * Both transports ask these through the shared list decisions, so a type moved
 * between the three places reaches `RestServer` and the runtime dispatcher at
 * once.
 */

import type { MetaItemQueryRefusal } from './meta-item-read-gate.js';

/**
 * [#39708] The list types whose items bind ONE object, and the key path that
 * binds it, read off the listed item itself (no other read). `view` and `form`
 * are not here: their steps in the list chain keep their own rules (a view is
 * matched with its `viewKind` and sorted for the switcher; a form is sorted by
 * name).
 *
 * Each path is the one key the type's schema declares for its object: an
 * action's and a tool's `objectName`, a mapping's `targetObject`, an object
 * extension's `extend`, a knowledge source's `source.object`, and `object` on
 * the rest. An optional binding (an action, a page, a tool) leaves an item that
 * binds none out of every object's list.
 */
export const META_LIST_OBJECT_BINDINGS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    action: Object.freeze(['objectName']),
    ai_context: Object.freeze(['object']),
    assignment_rule: Object.freeze(['object']),
    data: Object.freeze(['object']),
    dataset: Object.freeze(['object']),
    knowledge_source: Object.freeze(['source', 'object']),
    mapping: Object.freeze(['targetObject']),
    object_extension: Object.freeze(['extend']),
    page: Object.freeze(['object']),
    seed: Object.freeze(['object']),
    sharing_rule: Object.freeze(['object']),
    tool: Object.freeze(['objectName']),
    webhook: Object.freeze(['object']),
});

/**
 * [#39708] The list types whose items reference objects, but not one object at
 * one key, so what `?object=NAME` should keep there is not ruled. The parameter
 * is neither read nor refused on them (the answer they gave before this card),
 * so a ruling either way is a change of its own, not a reversal of a refusal.
 *
 *  - `api` — only an `object_operation` endpoint names an object
 *    (`objectParams.object`); a `flow` endpoint reaches one through its flow;
 *  - `dashboard` — each widget binds its own object or dataset;
 *  - `flow` — a record-triggered flow binds its trigger object inside its
 *    start node's `config`; other flows bind none;
 *  - `hook` — `object` names one object, several, or the `'*'` wildcard;
 *  - `permission` — a set grants on many objects (`objects`);
 *  - `report` — bound to a dataset, which binds the object: a read of another
 *    item;
 *  - `translation` — a bundle carries the labels of many objects.
 */
export const META_LIST_OBJECT_FILTER_UNRULED: ReadonlySet<string> = Object.freeze(new Set([
    'api', 'dashboard', 'flow', 'hook', 'permission', 'report', 'translation',
])) as ReadonlySet<string>;

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** Does the list chain's `?object=` step narrow this (FOLDED, singular) type? */
export function metaListServesObjectFilter(metaType: string): boolean {
    return metaType === 'view' || metaType === 'form' || hasOwn(META_LIST_OBJECT_BINDINGS, metaType);
}

/**
 * The object `item` binds under {@link META_LIST_OBJECT_BINDINGS}' path for
 * `metaType`, or `undefined` when it binds none (or the type is not there).
 */
export function metaListItemObject(metaType: string, item: unknown): string | undefined {
    if (!hasOwn(META_LIST_OBJECT_BINDINGS, metaType)) return undefined;
    let at: unknown = item;
    for (const key of META_LIST_OBJECT_BINDINGS[metaType]) {
        if (!at || typeof at !== 'object') return undefined;
        at = (at as Record<string, unknown>)[key];
    }
    return typeof at === 'string' && at !== '' ? at : undefined;
}

/** The types that serve `?object=`, sorted, for the refusal's sentence. */
function objectFilterTypes(): string {
    return ['view', 'form', ...Object.keys(META_LIST_OBJECT_BINDINGS)].sort().join(', ');
}

/**
 * [#39708] The list's answer to `?object=` or `?id=` on a type that serves no
 * such filter (rule 3 of this module's header): `400 VALIDATION_ERROR`, rule
 * `filter-not-served`, in the sentence family of the list's other narrowing
 * refusals (`NAMES_ON_PACKAGE_LIST_MESSAGE`, the empty and bracketed filter
 * refusals): which parameter, why no value of it could narrow this list, that
 * the list was not served, and what to send instead. `undefined` when neither
 * is present, or the type reads the one that is.
 *
 * Any value counts, the empty one too: the type reads no value of the name.
 * Asked by the list's recognition step (`metaListUnknownParamRefusal`), so both
 * transports refuse before any read. `metaType` is the FOLDED singular type.
 */
export function metaListFilterNotServedRefusal(metaType: string, query: unknown): MetaItemQueryRefusal | undefined {
    if (!query || typeof query !== 'object') return undefined;
    if (hasOwn(query, 'object') && !metaListServesObjectFilter(metaType) && !META_LIST_OBJECT_FILTER_UNRULED.has(metaType)) {
        return {
            status: 400,
            code: 'VALIDATION_ERROR',
            message:
                `Query parameter 'object' is not served on the '${metaType}' list: its items bind no object, `
                + `so no object name could narrow it. The list was not served. The object filter is served on these `
                + `lists: ${objectFilterTypes()}. Leave the parameter out to list every ${metaType} you can see.`,
            rule: 'filter-not-served',
        };
    }
    if (hasOwn(query, 'id') && metaType !== 'app') {
        const byName = metaType === 'package'
            ? ''
            : ` To narrow the list by item name, send ?names=NAME (several, comma-separated).`;
        return {
            status: 400,
            code: 'VALIDATION_ERROR',
            message:
                `Query parameter 'id' is not served on the '${metaType}' list: only the app list reads it. `
                + `The list was not served.${byName} Leave the parameter out to list every ${metaType} you can see.`,
            rule: 'filter-not-served',
        };
    }
    return undefined;
}
