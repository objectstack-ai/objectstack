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
 *  1. **filtered** — its items state their object in their own keys, so
 *     `?object=NAME` keeps the items that state that object, read off the
 *     listed item alone (no other item and no stored row is read). Either the
 *     item binds ONE object, by a key every item of the type spells the same
 *     way ({@link META_LIST_OBJECT_BINDINGS}, plus `view` and `form`, whose
 *     steps the chain keeps), or [#40386] it states none, one or several, or
 *     the `'*'` wildcard, in keys of its own ({@link META_LIST_OBJECT_STATEMENTS}:
 *     a hook's targets, a flow's trigger object, an object-operation
 *     endpoint's object, an app's object navigation items, a permission set's,
 *     a permission set adjustment's and a translation bundle's object entries,
 *     a cube's bare-name base). An
 *     item that states none is not one of any object's items; an item that
 *     states the wildcard is one of every object's.
 *  2. **unruled** — its items reach objects only through other items they
 *     name, or carry the object somewhere other than the listed item
 *     ({@link META_LIST_OBJECT_FILTER_UNRULED}): what "the items of object X"
 *     means there is a fork the ruling on this module keeps open until a
 *     caller is named (a report, a dashboard, a pull job, a skill, an agent, a
 *     book, a position or a queue reaches its objects through a dataset, a
 *     mapping, a context pack, skills, permission sets or positions; a field
 *     row's object is on the stored row's name; a package's only object key
 *     is its seed datasets, which say what it seeds, not what it is for). The
 *     parameter is left as it was on these types, neither read nor refused.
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

import { resolveFlowTriggerKind } from '@objectstack/spec/automation';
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
 * [#40386] What a listed item of a type in {@link META_LIST_OBJECT_STATEMENTS}
 * states about the objects it is for, in its own keys: the object names it
 * states, and whether it states the `'*'` wildcard (it is for every object).
 */
export interface MetaListObjectStatement {
    readonly objects: readonly string[];
    readonly everyObject: boolean;
}

/** A name an item states: a non-empty string (an empty one states nothing). */
const named = (v: unknown): v is string => typeof v === 'string' && v !== '';

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;

/** A statement of the names `names`, the `'*'` among them read as the wildcard. */
const statementOf = (names: readonly string[]): MetaListObjectStatement => ({
    objects: names.filter((n) => n !== '*'),
    everyObject: names.includes('*'),
});

/** The keys of an item's `objects` record (a permission set's grants, an adjustment's cells, a translation bundle's object entries). */
const objectsRecordKeys = (item: Record<string, unknown>): string[] =>
    Object.keys(asRecord(item.objects) ?? {}).filter(named);

/**
 * A cube's base, as the analytics service reads it: its `sql` when that is
 * one bare identifier (`BARE_IDENTIFIER` in `@objectstack/service-analytics`'s
 * `analytics-service.ts`); a statement base names no object.
 */
const BARE_CUBE_BASE = /^[a-z_][a-z0-9_]*$/i;

/** The `objectName` of every `type: 'object'` navigation item, at any depth of `children`. */
function objectNavigationTargets(items: unknown, out: string[]): string[] {
    if (!Array.isArray(items)) return out;
    for (const entry of items) {
        const nav = asRecord(entry);
        if (!nav) continue;
        if (nav.type === 'object' && named(nav.objectName)) out.push(nav.objectName);
        objectNavigationTargets(nav.children, out);
    }
    return out;
}

/**
 * [#40386] The list types whose items state the objects they are for in keys
 * of their own, but not as ONE object at one key (so they are not in
 * {@link META_LIST_OBJECT_BINDINGS}), and how each item's statement is read.
 * Each reader reads the listed item alone, as the list chain holds it when
 * `?object=` is applied (after the per-caller gate, and on `api` after the
 * served-set face): no other item and no stored row is read. Per type:
 *
 *  - `hook` — `object`: one name, an array of names, or `'*'`; an explicit
 *    `'*'` (alone or in the array) is the wildcard;
 *  - `flow` — its trigger object only, as the automation engine binds it
 *    (`resolveTriggerBinding` in `@objectstack/service-automation`): a
 *    record-triggered flow's start node `config.objectName`, a time-relative
 *    sweep's `config.timeRelative.object` (else `config.objectName`); a flow
 *    with no such trigger (screen, schedule, api, or started by hand) states
 *    none. The objects its later nodes read or write are not its trigger
 *    object and are not read;
 *  - `api` — an `object_operation` endpoint's `objectParams.object`, the one
 *    key the endpoint executor reads; a `flow` endpoint states none itself;
 *  - `app` — the `objectName` of each `type: 'object'` navigation item, under
 *    `navigation` and each area's `navigation`, at any depth of `children`;
 *  - `permission` — the keys of `objects`; a `'*'` entry is the wildcard;
 *  - `permission_extension` — [#42067] the keys of its own `objects`, read as
 *    a `permission`'s are (a `'*'` entry is the wildcard): the objects the
 *    adjustment itself adjusts. The set it names (`extend`) is not read, so an
 *    adjustment is listed under the objects it touches, not every object its
 *    set grants on;
 *  - `translation` — the keys of `objects` (labels translated per object);
 *  - `analytics_cube` — `sql` when it is one bare name (the analytics
 *    service's base object); a statement base states none, and `joins` (other
 *    cubes) are not followed.
 */
export const META_LIST_OBJECT_STATEMENTS: Readonly<Record<string, (item: Record<string, unknown>) => MetaListObjectStatement>> = Object.freeze({
    hook: (item: Record<string, unknown>) =>
        statementOf((Array.isArray(item.object) ? item.object : [item.object]).filter(named)),
    flow: (item: Record<string, unknown>) => {
        const nodes = Array.isArray(item.nodes) ? item.nodes : [];
        const start = asRecord(nodes.find((n) => asRecord(n)?.type === 'start'));
        const config = asRecord(start?.config) ?? {};
        const sweep = asRecord(config.timeRelative)?.object;
        const trigger = ({
            record_change: config.objectName,
            time_relative: typeof sweep === 'string' ? sweep : config.objectName,
        } as Partial<Record<string, unknown>>)[resolveFlowTriggerKind(item) ?? ''];
        return statementOf(named(trigger) && trigger !== '*' ? [trigger] : []);
    },
    api: (item: Record<string, unknown>) => {
        const object = item.type === 'object_operation' ? asRecord(item.objectParams)?.object : undefined;
        return statementOf(named(object) && object !== '*' ? [object] : []);
    },
    app: (item: Record<string, unknown>) => {
        const targets = objectNavigationTargets(item.navigation, []);
        if (Array.isArray(item.areas)) for (const area of item.areas) objectNavigationTargets(asRecord(area)?.navigation, targets);
        return { objects: [...new Set(targets)], everyObject: false };
    },
    permission: (item: Record<string, unknown>) => statementOf(objectsRecordKeys(item)),
    permission_extension: (item: Record<string, unknown>) => statementOf(objectsRecordKeys(item)),
    translation: (item: Record<string, unknown>) => ({ objects: objectsRecordKeys(item), everyObject: false }),
    analytics_cube: (item: Record<string, unknown>) => {
        const base = typeof item.sql === 'string' ? item.sql.trim() : '';
        return statementOf(BARE_CUBE_BASE.test(base) ? [base] : []);
    },
});

/**
 * [#39708, #40386] The list types whose items reach objects only through
 * other items they name, or whose object is not on the listed item, so what
 * `?object=NAME` should keep there is not taken: each is a declared fork, kept
 * open until a caller is named. Filtering one needs a read of other items (or
 * of the stored row), which the list does not make. The parameter is neither
 * read nor refused on them (the answer they gave before), so a later ruling
 * either way is a change of its own, not a reversal of a refusal.
 *
 *  - `agent` — an agent names its skills (`skills`), each of which reaches
 *    objects through its context pack and its tools: a read of other items,
 *    two hops; its write-back target (`writeBack.object`, #40902) states one
 *    object on the item, but keeping only the agents that state it would drop
 *    the ones that reach it through their skills, so it rules nothing alone;
 *  - `book` — a book's audience may name a permission set
 *    (`audience.permissionSet`), which grants on objects: a read of another
 *    item;
 *  - `dashboard` — each widget binds a dataset (`widgets[].dataset`), which
 *    binds the object: a read of another item;
 *  - `field` — a field row is named `object.field`, but the listed item
 *    carries that name only when its body states none: a row whose body
 *    states its column `name` is listed under the column name alone, so its
 *    object is on the stored row, not on the item — a read of another kind;
 *  - `job` — a pull job names a mapping (`pull.mapping`), which binds the
 *    object (`targetObject`): a read of another item; other jobs bind none;
 *  - `package` — a package's only object key is its manifest's seed datasets
 *    (`manifest.data[].object`), which say which objects it seeds; which
 *    package an object belongs to is ownership, ruled not a binding;
 *  - `position` — a position names the permission sets it distributes
 *    (`permissionSets`), which grant on objects: a read of other items;
 *  - `position_extension` — [#41796] an adjustment names the permission sets
 *    a position distributes in addition or no longer (`addSets[].name`,
 *    `removeSets`), which grant on objects: a read of other items;
 *  - `queue` — a queue's members name positions (`members[].value`), which
 *    name permission sets that grant on objects: a read of other items;
 *  - `report` — bound to a dataset (`dataset`, `blocks[].dataset`), which
 *    binds the object: a read of another item;
 *  - `skill` — a skill names its context pack (`context`, an `ai_context`),
 *    which binds the object: a read of another item; its tools may name
 *    others.
 */
export const META_LIST_OBJECT_FILTER_UNRULED: ReadonlySet<string> = Object.freeze(new Set([
    'agent', 'book', 'dashboard', 'field', 'job', 'package', 'position', 'position_extension', 'queue', 'report',
    'skill',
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
    return type === 'view' || type === 'form' || metaListObjectBindingType(type) !== undefined;
}

/**
 * [#39708, #40386] The canonical type whose own-key reading narrows
 * `metaType`'s list (step 4b of the list chain): one in
 * {@link META_LIST_OBJECT_BINDINGS} or {@link META_LIST_OBJECT_STATEMENTS}.
 * `undefined` when the type's items state no object of their own (or the type
 * is `view` or `form`, whose own steps run).
 */
export function metaListObjectBindingType(metaType: string): string | undefined {
    const type = canonical(metaType);
    return hasOwn(META_LIST_OBJECT_BINDINGS, type) || hasOwn(META_LIST_OBJECT_STATEMENTS, type) ? type : undefined;
}

/**
 * [#40385] The owners an action spells when it belongs to no object: the
 * runtime's canonical `'global'` and the legacy `'*'`. The platform's other
 * readers of an action's owner read them as no object (`isObjectLessActionKey`
 * in `@objectstack/objectql`, `actionObjectOf` in
 * `@objectstack/metadata-protocol`, `boundObjectOf` in `@objectstack/metadata`).
 */
const OBJECT_LESS_ACTION_OWNERS: ReadonlySet<string> = new Set(['global', '*']);

/**
 * The object `item` binds under {@link META_LIST_OBJECT_BINDINGS}' path for
 * `metaType` (asked of its canonical type), or `undefined` when it binds none
 * (or the type is not there). An `action` that states no `objectName` is read
 * at `object` ({@link OBJECT_BINDING_FALLBACKS}); [#40385] the first owner an
 * action states decides, and a placeholder owner (`'global'`, `'*'`) is no
 * object, as the platform's other readers of an action's owner read it
 * ({@link OBJECT_LESS_ACTION_OWNERS}).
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
        if (typeof at === 'string' && at !== '') {
            return type === 'action' && OBJECT_LESS_ACTION_OWNERS.has(at) ? undefined : at;
        }
    }
    return undefined;
}

/**
 * [#40386] What `item` of `metaType` (asked of its canonical type) states
 * about its objects under {@link META_LIST_OBJECT_STATEMENTS}, or `undefined`
 * when the type is not there or the item is no record.
 */
export function metaListItemObjectStatement(metaType: string, item: unknown): MetaListObjectStatement | undefined {
    const type = canonical(metaType);
    const record = asRecord(item);
    if (!record || !hasOwn(META_LIST_OBJECT_STATEMENTS, type)) return undefined;
    return META_LIST_OBJECT_STATEMENTS[type](record);
}

/**
 * [#39708, #40386] Is `item` one of object `name`'s items on `metaType`'s list
 * (step 4b of the list chain, asked of the canonical type)? On a type in
 * {@link META_LIST_OBJECT_BINDINGS}, when the one object it binds is `name`;
 * on a type in {@link META_LIST_OBJECT_STATEMENTS}, when it states `name` or
 * the `'*'` wildcard. An item that states no object is no object's item.
 */
export function metaListItemBindsObject(metaType: string, item: unknown, name: string): boolean {
    const type = canonical(metaType);
    if (hasOwn(META_LIST_OBJECT_BINDINGS, type)) return metaListItemObject(type, item) === name;
    const statement = metaListItemObjectStatement(type, item);
    return !!statement && (statement.everyObject || statement.objects.includes(name));
}

/**
 * [#39708] Is `type` (canonical) in one of this module's three places, or
 * `view` / `form`? A type that is not answers both parameters as before.
 */
function isRuledListType(type: string): boolean {
    return type === 'view' || type === 'form' || metaListObjectBindingType(type) !== undefined
        || META_LIST_OBJECT_FILTER_UNRULED.has(type) || META_LIST_OBJECT_FILTER_REFUSED.has(type);
}

/** The types that serve `?object=`, sorted, for the refusal's sentence. */
function objectFilterTypes(): string {
    return ['view', 'form', ...Object.keys(META_LIST_OBJECT_BINDINGS), ...Object.keys(META_LIST_OBJECT_STATEMENTS)]
        .sort().join(', ');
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
