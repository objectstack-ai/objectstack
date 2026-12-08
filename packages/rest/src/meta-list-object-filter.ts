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
 *  2. **unruled** — its items reach objects, but not ONE at one key of the
 *     listed item ({@link META_LIST_OBJECT_FILTER_UNRULED}): what "the items
 *     of object X" means there is a decision this card does not take (a hook
 *     names one object, several, or the `'*'` wildcard; an app names one per
 *     navigation item; a cube names its base in `sql`, a table or a
 *     statement; a package's manifest carries seed datasets bound to objects;
 *     a report, a skill, an agent, a book, a position or a queue reaches its
 *     objects through other items it names, at any depth: a dataset, a
 *     context pack, skills, permission sets, positions). The parameter is
 *     left as it was on these types, neither read nor refused, until that is
 *     ruled.
 *  3. **refused** — every other type: no key of its items names an object,
 *     and no item they name reaches one, at any depth (the package an item
 *     belongs to is not a binding: every item has one), so no object name
 *     could narrow the list. The `object` list is refused too: each of its
 *     items IS an object. `400 VALIDATION_ERROR`
 *     ({@link metaListFilterNotServedRefusal}), before any read, with a reason
 *     that is true of the type ({@link metaListObjectFilterRefusalReason}).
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
 * [#39708] The list types whose items reach objects, but not one object at one
 * key of the listed item, so what `?object=NAME` should keep there is not
 * ruled. A type whose items reach an object through other items they name
 * counts here, at any depth: filtering it needs a read of those items, which
 * this card does not add. The parameter is neither read nor refused on them
 * (the answer they gave before this card), so a ruling either way is a change
 * of its own, not a reversal of a refusal.
 *
 *  - `agent` — an agent names its skills (`skills`), each of which reaches
 *    objects through its context pack and its tools: a read of other items;
 *  - `analytics_cube` — a cube names its base in `sql`: a table, which the
 *    analytics service reads as the cube's object when it is a bare name, or a
 *    statement; its `joins` reach other cubes and their objects. Which cubes
 *    are an object's (the base alone, or the joined ones too; a statement
 *    base) is not ruled;
 *  - `api` — only an `object_operation` endpoint names an object
 *    (`objectParams.object`); a `flow` endpoint reaches one through its flow;
 *  - `app` — each object navigation item names its own object
 *    (`objectName`, under `navigation` and under each area's `navigation`),
 *    so an app names none, one or many;
 *  - `book` — a book's audience may name a permission set
 *    (`audience.permissionSet`), which grants on objects: a read of another
 *    item;
 *  - `dashboard` — each widget binds its own object or dataset;
 *  - `field` — a field row is named `object.field`, but the listed item
 *    carries that name only when its body states none: a row whose body
 *    states its column `name` is listed under the column name alone, so its
 *    object is on the stored row, not on the item — a read of another kind;
 *  - `flow` — a record-triggered flow binds its trigger object inside its
 *    start node's `config`; other flows bind none;
 *  - `hook` — `object` names one object, several, or the `'*'` wildcard;
 *  - `job` — a pull job names a mapping (`pull.mapping`), which binds the
 *    object (`targetObject`): a read of another item; other jobs bind none;
 *  - `package` — a package's manifest may carry seed datasets, each bound to
 *    an object (`manifest.data[].object`): which packages are an object's is
 *    not ruled;
 *  - `permission` — a set grants on many objects (`objects`);
 *  - `position` — a position names the permission sets it distributes
 *    (`permissionSets`), which grant on objects: a read of other items;
 *  - `queue` — a queue's members name positions (`members[].value`), which
 *    name permission sets that grant on objects: a read of other items;
 *  - `report` — bound to a dataset, which binds the object: a read of another
 *    item;
 *  - `skill` — a skill names its context pack (`context`, an `ai_context`),
 *    which binds the object: a read of another item; its tools may name
 *    others;
 *  - `translation` — a bundle carries the labels of many objects.
 */
export const META_LIST_OBJECT_FILTER_UNRULED: ReadonlySet<string> = Object.freeze(new Set([
    'agent', 'analytics_cube', 'api', 'app', 'book', 'dashboard', 'field', 'flow', 'hook', 'job', 'package',
    'permission', 'position', 'queue', 'report', 'skill', 'translation',
])) as ReadonlySet<string>;

/**
 * [#39708] Why `?object=` cannot narrow a refused type's list, where the
 * general reason ("no key of its items names an object") would not be true of
 * it: an `object` item is an object itself.
 */
const OBJECT_FILTER_REFUSAL_REASONS: Readonly<Record<string, string>> = Object.freeze({
    object: 'each item is an object itself, not an item bound to one, so no object name could narrow it. '
        + 'To read one object\'s definition, send ?names=NAME.',
});

/** The reason `?object=` cannot narrow `metaType`'s list, true of that type (FOLDED, singular). */
export function metaListObjectFilterRefusalReason(metaType: string): string {
    return hasOwn(OBJECT_FILTER_REFUSAL_REASONS, metaType)
        ? OBJECT_FILTER_REFUSAL_REASONS[metaType]
        : 'no key of its items names an object, so no object name could narrow it.';
}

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
 * refusals): which parameter, why no value of it could narrow this list (a
 * reason true of the type, {@link metaListObjectFilterRefusalReason}), that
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
                `Query parameter 'object' is not served on the '${metaType}' list: `
                + `${metaListObjectFilterRefusalReason(metaType)} The list was not served. The object filter is served `
                + `on these lists: ${objectFilterTypes()}. Leave the parameter out to list every ${metaType} you can see.`,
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
