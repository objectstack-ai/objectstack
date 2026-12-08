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
 * Each type the platform ships is now in exactly one of three places:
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
 *  3. **refused** — the types named in {@link META_LIST_OBJECT_FILTER_REFUSED}:
 *     no key of their items names an object, and no item they name reaches
 *     one, at any depth (the package an item belongs to is not a binding:
 *     every item has one), so no object name could narrow the list. The
 *     `object` list is refused too: each of its items IS an object.
 *     `400 VALIDATION_ERROR` ({@link metaListFilterNotServedRefusal}), before
 *     any read, with a reason that is true of the type
 *     ({@link metaListObjectFilterRefusalReason}).
 *
 * A type in none of the three — a plugin-registered type, whose items this
 * module has never read, or a segment that names no type at all — answers as
 * it did before this card: nothing here reads or refuses either parameter on
 * it (the list's type check still answers a segment that is no type). Nothing
 * is refused by default.
 *
 * `?id=` is read on `app` alone (an app's `name`); on every other type of the
 * three places (and `view` and `form`) it is refused the same way, pointing at
 * `?names=`, the list's by-name filter. A type in none of them answers `?id=`
 * as before, for the reason above.
 *
 * Every decision here is asked of the CANONICAL type: the `:type` segment is
 * folded through the full `/meta` URL-spelling contract (`canonicalMetaUrlType`,
 * the fold the list itself is read under), so `/meta/sharing_rules`,
 * `/meta/sharingRules` and `/meta/sharing_rule` answer alike. The transports
 * fold the segment with the manifest-collection map alone, which leaves the
 * snake_case plurals (`sharing_rules`, `fields`, `translations`, …) unfolded.
 *
 * Both transports ask these through the shared list decisions, so a type moved
 * between the three places reaches `RestServer` and the runtime dispatcher at
 * once.
 */

import { canonicalMetaUrlType } from '@objectstack/spec/shared';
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
 * binds none out of every object's list. An action that states no `objectName`
 * is read at `object`, as the platform's other readers of its owner read it
 * ({@link metaListItemObject}).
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
 * [#39708] The list types that refuse `?object=`: no key of their items names
 * an object, and no item they name reaches one, at any depth; and `object`,
 * each of whose items is an object. A closed list, never a default: a type in
 * none of this module's tables answers as before (this module's header).
 * Held true of each type by the class guard in
 * `meta-list-object-filter-39708.test.ts`, which walks the type's schema.
 */
export const META_LIST_OBJECT_FILTER_REFUSED: ReadonlySet<string> = Object.freeze(new Set([
    'capability', 'connector', 'datasource', 'doc', 'email_template', 'external_catalog', 'object', 'picklist',
    'picklist_extension',
])) as ReadonlySet<string>;

/**
 * [#39708] Where an item of a type in {@link META_LIST_OBJECT_BINDINGS} states
 * its object when the binding key is absent: an `action` collected from a
 * bundle carries its owner as `object`, the key the platform's other readers
 * of an action's owner read after `objectName` (`standaloneActionOwnerKey` in
 * `@objectstack/objectql`, `actionObjectOf` in `@objectstack/metadata-protocol`),
 * so the filter lists an action under the object every other reader owns it by.
 */
const OBJECT_BINDING_FALLBACKS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    action: Object.freeze(['object']),
});

/**
 * [#39708] Why `?object=` cannot narrow a refused type's list, where the
 * general reason ("no key of its items names an object") would not be true of
 * it: an `object` item is an object itself.
 */
const OBJECT_FILTER_REFUSAL_REASONS: Readonly<Record<string, string>> = Object.freeze({
    object: 'each item is an object itself, not an item bound to one, so no object name could narrow it. '
        + 'To read one object\'s definition, send ?names=NAME.',
});

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * [#39708] The canonical type of a `/meta/:type` segment, as the list is read
 * under it: the full URL-spelling fold, so a snake_case plural the transports'
 * manifest-collection fold leaves unfolded (`sharing_rules`, `fields`) is asked
 * as its type.
 */
const canonical = (metaType: string): string => canonicalMetaUrlType(metaType);

/** The reason `?object=` cannot narrow `metaType`'s list, true of that type (asked of its canonical type). */
export function metaListObjectFilterRefusalReason(metaType: string): string {
    const type = canonical(metaType);
    return hasOwn(OBJECT_FILTER_REFUSAL_REASONS, type)
        ? OBJECT_FILTER_REFUSAL_REASONS[type]
        : 'no key of its items names an object, so no object name could narrow it.';
}

/** Does the list chain's `?object=` step narrow this type (asked of its canonical type)? */
export function metaListServesObjectFilter(metaType: string): boolean {
    const type = canonical(metaType);
    return type === 'view' || type === 'form' || hasOwn(META_LIST_OBJECT_BINDINGS, type);
}

/**
 * [#39708] The canonical type whose {@link META_LIST_OBJECT_BINDINGS} entry
 * narrows `metaType`'s list (step 4b of the list chain), or `undefined` when
 * the type's items bind no one object at one key (or the type is `view` or
 * `form`, whose own steps run).
 */
export function metaListObjectBindingType(metaType: string): string | undefined {
    const type = canonical(metaType);
    return hasOwn(META_LIST_OBJECT_BINDINGS, type) ? type : undefined;
}

/**
 * The object `item` binds under {@link META_LIST_OBJECT_BINDINGS}' path for
 * `metaType` (asked of its canonical type), or `undefined` when it binds none
 * (or the type is not there). An `action` that states no `objectName` is read
 * at `object` ({@link OBJECT_BINDING_FALLBACKS}).
 */
export function metaListItemObject(metaType: string, item: unknown): string | undefined {
    const type = canonical(metaType);
    if (!hasOwn(META_LIST_OBJECT_BINDINGS, type)) return undefined;
    const paths = [META_LIST_OBJECT_BINDINGS[type], ...(hasOwn(OBJECT_BINDING_FALLBACKS, type) ? [OBJECT_BINDING_FALLBACKS[type]] : [])];
    for (const path of paths) {
        let at: unknown = item;
        for (const key of path) {
            if (!at || typeof at !== 'object') { at = undefined; break; }
            at = (at as Record<string, unknown>)[key];
        }
        if (typeof at === 'string' && at !== '') return at;
    }
    return undefined;
}

/**
 * [#39708] Is `type` (canonical) in one of this module's three places, or
 * `view` / `form`? A type that is not answers both parameters as before.
 */
function isRuledListType(type: string): boolean {
    return type === 'view' || type === 'form' || hasOwn(META_LIST_OBJECT_BINDINGS, type)
        || META_LIST_OBJECT_FILTER_UNRULED.has(type) || META_LIST_OBJECT_FILTER_REFUSED.has(type);
}

/** The types that serve `?object=`, sorted, for the refusal's sentence. */
function objectFilterTypes(): string {
    return ['view', 'form', ...Object.keys(META_LIST_OBJECT_BINDINGS)].sort().join(', ');
}

/**
 * [#39708] The list's answer to `?object=` on a type that refuses it
 * ({@link META_LIST_OBJECT_FILTER_REFUSED}) or `?id=` on a ruled type but
 * `app` (rule 3 of this module's header): `400 VALIDATION_ERROR`, rule
 * `filter-not-served`, in the sentence family of the list's other narrowing
 * refusals (`NAMES_ON_PACKAGE_LIST_MESSAGE`, the empty and bracketed filter
 * refusals): which parameter, why no value of it could narrow this list (a
 * reason true of the type, {@link metaListObjectFilterRefusalReason}), that
 * the list was not served, and what to send instead. `undefined` when neither
 * is present, the type reads the one that is, the type is unruled, or the
 * type is in none of this module's tables (a plugin-registered type, or a
 * segment that names no type: both answer as before).
 *
 * Any value counts, the empty one too: the type reads no value of the name.
 * Asked by the list's recognition step (`metaListUnknownParamRefusal`), so both
 * transports refuse before any read. `metaType` is folded to its canonical
 * type here, and the sentence names that type.
 */
export function metaListFilterNotServedRefusal(metaType: string, query: unknown): MetaItemQueryRefusal | undefined {
    if (!query || typeof query !== 'object') return undefined;
    const type = canonical(metaType);
    if (hasOwn(query, 'object') && META_LIST_OBJECT_FILTER_REFUSED.has(type)) {
        return {
            status: 400,
            code: 'VALIDATION_ERROR',
            message:
                `Query parameter 'object' is not served on the '${type}' list: `
                + `${metaListObjectFilterRefusalReason(type)} The list was not served. The object filter is served `
                + `on these lists: ${objectFilterTypes()}. Leave the parameter out to list every ${type} you can see.`,
            rule: 'filter-not-served',
        };
    }
    if (hasOwn(query, 'id') && type !== 'app' && isRuledListType(type)) {
        const byName = type === 'package'
            ? ''
            : ` To narrow the list by item name, send ?names=NAME (several, comma-separated).`;
        return {
            status: 400,
            code: 'VALIDATION_ERROR',
            message:
                `Query parameter 'id' is not served on the '${type}' list: only the app list reads it. `
                + `The list was not served.${byName} Leave the parameter out to list every ${type} you can see.`,
            rule: 'filter-not-served',
        };
    }
    return undefined;
}
