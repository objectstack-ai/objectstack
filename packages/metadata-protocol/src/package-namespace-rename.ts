// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0070 D4, #30794] ⭐ THE ONE RENAME ENGINE: a package's items, re-namespaced
 * from the source namespace into a target namespace, as pure functions over
 * item bodies — no store, no host, no write.
 *
 * Two doors copy a package under a namespace of its own, and both call this:
 *
 *  - `duplicatePackage` (ADR-0070 D4), over the source base's stored rows;
 *  - the `unmanaged` install's copy-once import (ADR-0131 D6, `targetNamespace`),
 *    over the package body it is handed, after the view containers are
 *    expanded into the names they serve (`package-unmanaged-install.ts`).
 *
 * ⛔ There is no second copy of these rules. The rename logic below was the body
 * of `duplicatePackage` (fixes #19417, #19577, #23510, #24547, and the objectql
 * `protocol-duplicate-package-*` battery); it moved here whole, and the
 * duplicate now calls it. The same package sent through either door with one
 * target namespace yields identical items — the parity the objectql battery
 * pins.
 *
 * What a caller does around it, and what this module never does:
 *  - it hands every item it will copy ({@link NamespaceRenameItem}), its body
 *    parsed (`undefined` for a body that does not parse — the caller reports
 *    that one at its own name);
 *  - it asks {@link NamespaceRename.objectRefusal} before it writes an object,
 *    {@link NamespaceRename.copyName} for the name each item is written under,
 *    and {@link NamespaceRename.rewrite} for the body, after converting the
 *    body to today's protocol;
 *  - it delivers each refusal its own way: the duplicate is per-item
 *    best-effort (`failed[]`), the import is all or nothing (one refusal
 *    before the base exists).
 */

import { SysMetadataObject } from '@objectstack/metadata-core';
import { METADATA_ITEM_NAME_PATTERN, pluralToSingular } from '@objectstack/spec/shared';
import { REFERENCE_SITES } from './reference-sites.js';

/** One item a copy writes, as the rename engine reads it. */
export interface NamespaceRenameItem {
    /** The type as the caller holds it (a stored row's spelling, or the canonical singular). */
    type: string;
    /** The item's name in the SOURCE package. */
    name: string;
    /** The parsed body; `undefined` when it does not parse. */
    body: unknown;
}

/** What the engine is told about the copy. */
export interface NamespaceRenameInput {
    /** The source package's id, named by the refusals. */
    sourcePackageId: string;
    /** The source's namespace; `''` when the source declares none and none derives. */
    sourceNamespace: string;
    /** The namespace every copied object name takes. Already judged by the caller's declaration. */
    targetNamespace: string;
    /** Every item the copy writes. */
    items: ReadonlyArray<NamespaceRenameItem>;
    /** The door's verb, for the remedy every refusal ends with ("then duplicate again"). */
    retryVerb: 'duplicate' | 'install';
    /**
     * [#35157] The source package stays installed beside the copy, in the same
     * deployment — true for `duplicatePackage`, whose source is a stored base.
     * A capability the copy cannot give a name of its own is then one gate
     * shared by the copy and its source, so every item naming one is refused
     * (see {@link planNamespaceRename}). Absent for the unmanaged import, whose
     * source is a package body it is handed.
     */
    sourceStaysInstalled?: boolean;
}

/** One body, re-namespaced — or the reason it cannot be. */
export type NamespaceRewriteOutcome = { item: unknown } | { refusal: string };

/** The rename a copy applies, planned once over every item. */
export interface NamespaceRename {
    readonly sourceNamespace: string;
    readonly targetNamespace: string;
    /** Every object the copy renames: source name → copy name. One-to-one. */
    readonly objectRenames: ReadonlyMap<string, string>;
    /**
     * Why an object cannot be copied — its copy name is claimed by another
     * object's copy or by an object the source holds — or `undefined`.
     */
    objectRefusal(name: string): string | undefined;
    /** The name an item is copied under. */
    copyName(type: string, name: string): string;
    /**
     * Why an item's copy name cannot be stored — it breaks the item-name
     * grammar, or the storage identifier limit (an object's name is its table
     * name) — or `undefined`. Asked by the unmanaged import, which refuses
     * before any write; ⛔ not by the duplicate, whose door this card does not
     * narrow.
     */
    copyNameRefusal(type: string, name: string): string | undefined;
    /**
     * The body as the copy writes it: every name the copy renames rewritten
     * (an object's, a flow's at the sites that call a flow, #38595, every
     * renamed item's at a site of the derived index that names its type, #38644,
     * and a connector's where a mapping, a datasource or a flow step names one, #45409),
     * `name` set to {@link copyName}, a permission set's field-rule keys
     * following the renamed objects — or the collision that refuses it.
     * `item` is the body converted to today's protocol; `name` is its SOURCE
     * name.
     */
    rewrite(type: string, name: string, item: unknown): NamespaceRewriteOutcome;
    /**
     * [#39358] A `seed` body as the copy writes it. A seed's `records` are rows
     * of DATA, never metadata, so the body never goes through {@link rewrite}:
     * its free-text pass would rename a record value spelled like a prefixed
     * object name, and its reference-site pass a record field keyed `object`.
     * Only the two places a seed names an object follow the copy, each mapped
     * through {@link objectRenames} whole: `object`, and every `dependsOn`
     * entry — `dependsOn` is not a reference site, so a name the free-text pass
     * does not reach (a bare object, or a prefixed one that is also a field
     * key) stayed the source's and the copy's seed load refused it. No `name`
     * is set: a seed is addressed by its row name, and `SeedSchema` refuses one.
     *
     * `objectNamed`: the caller already set `object` to the copy's name (the
     * unmanaged import plans it), so only `dependsOn` is mapped — mapping a
     * copy name through the source map again could rename it twice.
     */
    rewriteSeed(item: unknown, options?: { objectNamed?: boolean }): unknown;
}

/**
 * The platform-reserved namespaces (`ManifestSchema.namespace`'s rule:
 * "Platform-reserved namespaces: "base", "system", "sys""), which many
 * packages share, so none can carry one copy's names. Asked by the unmanaged
 * import's `targetNamespace`. [#40601] One set, `@objectstack/metadata-core`'s,
 * which the install and publish doors' platform-marker refusal reads too.
 */
export { PLATFORM_RESERVED_NAMESPACES } from '@objectstack/metadata-core';

/**
 * [#30794] The storage identifier limit an OBJECT name meets: an object name is
 * its table name (Prime Directive #6), and Postgres keeps 63 bytes of an
 * identifier (MySQL 64), so a longer copy name is cut there and two copied
 * tables can land on one. Object names are ASCII (`/^[a-z_][a-z0-9_]*$/`), so
 * characters are bytes.
 */
export const OBJECT_TABLE_IDENTIFIER_LIMIT = 63;

/**
 * [#30794] The storage limit EVERY item name meets: the width of the
 * `sys_metadata.name` column that stores it, read off its declaration — the
 * column the record validator refuses a longer value at.
 */
export const METADATA_ITEM_NAME_STORAGE_LIMIT: number =
    (SysMetadataObject.fields as Record<string, { maxLength?: number }>).name?.maxLength ?? 255;

/** A `view` row, in either spelling of the type. */
function isViewType(type: string): boolean {
    return pluralToSingular(String(type)) === 'view';
}

/** A `capability` row, in either spelling of the type. */
function isCapabilityType(type: string): boolean {
    return pluralToSingular(String(type)) === 'capability';
}

/**
 * [#38595] The keys that name an action's EXECUTOR beside its `target`: `type`
 * on an action (`ActionSchema`, an inline action, an `action:group` member, an
 * API endpoint), `actionType` on an `action:button` / `action:icon` page block,
 * whose `type` is the component itself. When the executor is `'flow'`, the
 * `target` is a flow name ("the flow name to invoke", `ActionSchema`'s
 * docblock), so it is a flow reference site. See `flowTargetSite` below.
 */
const FLOW_EXECUTOR_KEYS = ['type', 'actionType'] as const;

/**
 * [#44489] The properties a producer declares a target for (`.meta({ xReference })`,
 * the index's `declared` sites). The declaration speaks for the type that makes
 * it and no other: a position's `permissionSets` names permission sets, while a
 * flow step's `config.fields.permissionSet` is a record value and a page
 * component's `properties.permissionSet` the component's own word.
 */
const DECLARED_REFERENCE_PROPERTIES: ReadonlySet<string> = new Set(
    [...REFERENCE_SITES.byTarget.values()].flat().filter((site) => site.declared).map((site) => site.property),
);

/**
 * [#38644] ⭐ THE SITE MAP IS THE DERIVED INDEX, EVERY TARGET OF IT: a
 * property → the ONE metadata type it names, read off `REFERENCE_SITES.byTarget`
 * whole — `objectName` → `object`, `flowName` → `flow`, `dashboardName` →
 * `dashboard`, a translation's `pages` → `page`, and every site a later
 * derivation adds — by property, wherever it occurs in any item, as the object
 * and flow sites always were. There is no second, hand-kept list of nouns: a
 * site the index answers is a site the rename follows (what a site renames is
 * the copy's own items of that type, `planNamespaceRename` below).
 *
 * Two derived exclusions, both read off the index, never written here:
 *  - a target the index itself cannot answer by key
 *    (`unanswerableTargetTypes`, today `field`: its items are addressed
 *    `<object>.<field>` while every site holds the bare field name — an
 *    object's own `fields` record among them);
 *  - a property the index lists under two targets: one value cannot be
 *    renamed as two types, so it is renamed as neither here — and is read off
 *    the ITEM'S OWN TYPE instead ({@link REFERENCE_PROPERTY_TARGETS_BY_TYPE});
 *  - [#44489] a property whose target its producer declares
 *    ({@link DECLARED_REFERENCE_PROPERTIES}): read off the item's own type too.
 */
const REFERENCE_PROPERTY_TARGETS: ReadonlyMap<string, string> = (() => {
    const targetsOf = new Map<string, Set<string>>();
    for (const [target, sites] of REFERENCE_SITES.byTarget) {
        for (const { property } of sites) {
            const targets = targetsOf.get(property) ?? new Set<string>();
            targets.add(target);
            targetsOf.set(property, targets);
        }
    }
    const unanswerable = new Set(REFERENCE_SITES.unanswerableTargetTypes);
    const out = new Map<string, string>();
    for (const [property, targets] of targetsOf) {
        const [only] = targets;
        if (targets.size === 1 && only !== undefined && !unanswerable.has(only)
            && !DECLARED_REFERENCE_PROPERTIES.has(property)) out.set(property, only);
    }
    return out;
})();

/**
 * [#38945] A property the index lists under TWO targets, resolved by the type
 * of the item being copied: source type → property → the one target that type's
 * own sites give it. Today one such property: `pages` names `page` items on
 * a translation (its `pages` keys) and `doc` items on a book (a group's
 * `pages`, declared so by the producer's `xReference: 'doc'`). The property-wide
 * map above must drop it, or a book's doc pins would be renamed as pages; read
 * by the item's type, each copy renames its own pins as what they name.
 *
 * [#44489] A property whose target a producer declares is resolved here as well,
 * whatever number of targets it has: the declaration is that type's own.
 *
 * Only these properties land here, so a property the naming rule gives one
 * target keeps its "wherever it occurs, in any item" reach exactly as
 * before; and a type whose own sites still give a property two targets, or
 * none, renames it as nothing — the exclusion above, narrowed to that type.
 */
const REFERENCE_PROPERTY_TARGETS_BY_TYPE: ReadonlyMap<string, ReadonlyMap<string, string>> = (() => {
    const unanswerable = new Set(REFERENCE_SITES.unanswerableTargetTypes);
    const targetsOf = new Map<string, Set<string>>();
    const byType = new Map<string, Map<string, Set<string>>>();
    for (const [target, sites] of REFERENCE_SITES.byTarget) {
        for (const { fromType, property } of sites) {
            targetsOf.set(property, (targetsOf.get(property) ?? new Set<string>()).add(target));
            const props = byType.get(fromType) ?? new Map<string, Set<string>>();
            props.set(property, (props.get(property) ?? new Set<string>()).add(target));
            byType.set(fromType, props);
        }
    }
    const out = new Map<string, Map<string, string>>();
    for (const [fromType, props] of byType) {
        for (const [property, targets] of props) {
            if ((targetsOf.get(property)?.size ?? 0) < 2 && !DECLARED_REFERENCE_PROPERTIES.has(property)) continue;
            const [only] = targets;
            if (targets.size !== 1 || only === undefined || unanswerable.has(only)) continue;
            const own = out.get(fromType) ?? new Map<string, string>();
            own.set(property, only);
            out.set(fromType, own);
        }
    }
    return out;
})();

/** The metadata type a reference site names (`'object'`, `'flow'`, `'dashboard'`, …), for the rename engine. */
type ReferenceSiteNoun = string;

/**
 * [#45409] The three places a body names a CONNECTOR: source type → the
 * property, and the path of the one declared block that holds it. A mapping's
 * `connectorSource.connector` (`MappingSchema`), a datasource's
 * `external.connector` (`DatasourceSchema`: the instance whose credential it
 * borrows), and the `connectorConfig.connectorId` of a flow step
 * (`FlowNodeSchema`), a step of a nested region included (every region keeps
 * its steps in a `nodes` list).
 *
 * ⚠️ Written by hand because the derived index cannot answer them: `connector`
 * is a stored kind but not a member of `DEFAULT_METADATA_TYPE_REGISTRY`, so the
 * index has no such target, and an `xReference: 'connector'` at the producer
 * names no declared type and makes the property a site for nothing.
 * ⛔ Keyed on the type, the block and the property together: `connector` or
 * `connectorId` anywhere else (a fixed `input` value a pull or a step sends, a
 * record field of that name) is data and is left as written.
 */
const CONNECTOR_REFERENCE_SITES: ReadonlyMap<string, { readonly property: string; readonly block: RegExp }> = new Map([
    ['mapping', { property: 'connector', block: /^connectorSource$/ }],
    ['datasource', { property: 'connector', block: /^external$/ }],
    ['flow', { property: 'connectorId', block: /(?:^|\.)nodes\[\d+\]\.connectorConfig$/ }],
]);

/**
 * [#38595, #38685, #38644] Which reference site `node[key]` is, if any — the
 * ONE answer the rename engine's walk (`deepRewrite` below) and
 * {@link flowReferencesOf} both read, so the duplicate's close withdraws
 * exactly what the rename rewrote as a flow name, never a second list.
 *
 * In order: a property of the derived index ({@link REFERENCE_PROPERTY_TARGETS}),
 * or, for a property it lists under two targets or a producer declares, the one
 * target the copied item's own type gives it ({@link REFERENCE_PROPERTY_TARGETS_BY_TYPE}, read
 * only when `itemType` is passed); then the `name` of an entry under a site (`inherited`), which names what the
 * site names; then the two hand-written flow sites; then the connector sites
 * ({@link CONNECTOR_REFERENCE_SITES}), read only when `itemType` is passed, off
 * `at`, the path of `node` in the body.
 *
 * ⚠️ THE HAND-WRITTEN FLOW SITES, each keyed on a declared shape and nothing
 * else, because the property alone names a URL, a script, a page, an endpoint
 * or a form on the other executors — a property-wide site would rewrite those
 * too, and its "Used by" answer (`findReferencesToMeta`) would list them as
 * flow references:
 *  - an action's `target` when its executor is `'flow'` ({@link FLOW_EXECUTOR_KEYS});
 *  - [#38644] a dashboard header action's `actionUrl` beside
 *    `actionType: 'flow'` (`DashboardHeaderActionSchema`, which spells the
 *    target `actionUrl`: "On every other `actionType` it names the script,
 *    flow, page, endpoint or form").
 */
function referenceSiteAt(
    node: Record<string, unknown>, key: string, inherited: ReferenceSiteNoun | undefined,
    itemType?: string, at = '',
): ReferenceSiteNoun | undefined {
    const derived = REFERENCE_PROPERTY_TARGETS.get(key)
        ?? (itemType === undefined ? undefined : REFERENCE_PROPERTY_TARGETS_BY_TYPE.get(itemType)?.get(key));
    if (derived !== undefined) return derived;
    if (inherited !== undefined && key === 'name') return inherited;
    if (key === 'target' && typeof node.target === 'string'
        && FLOW_EXECUTOR_KEYS.some((executor) => node[executor] === 'flow')) return 'flow';
    if (key === 'actionUrl' && typeof node.actionUrl === 'string' && node.actionType === 'flow') return 'flow';
    const connectorSite = itemType === undefined ? undefined : CONNECTOR_REFERENCE_SITES.get(itemType);
    return connectorSite?.property === key && connectorSite.block.test(at) ? 'connector' : undefined;
}

/** One flow name a body holds at a flow reference site, and where. */
export interface FlowReference {
    /** The flow name, as the body spells it. */
    readonly flow: string;
    /** The path of the site in the body (`nodes[1].config.flowName`, `target`, `flows.crm_child`). */
    readonly at: string;
}

/**
 * [#38685] Every flow name `item` holds at a flow reference site, at any
 * depth: the sites the rename engine rewrites a renamed flow's name at
 * ({@link referenceSiteAt}) — a `flowName` (a `subflow` / `map` step's
 * `config`), a translation's `flows` keys, the `name` of an entry under such
 * a site, a `target` beside a `'flow'` executor (an action, an inline
 * action in a view or page, an `action:button` block's `actionType`), and a
 * dashboard header action's `actionUrl` beside `actionType: 'flow'`. The walk
 * is the rename's own: the same site at the same node, carried into array
 * elements and record keys as the rename carries it, and never into a
 * capability list ({@link CAPABILITY_REFERENCE_KEYS}), which the rename walks
 * apart. Pure; names are reported as spelled, whatever flows exist.
 *
 * `duplicatePackage` reads it on each copied body to take back an item that
 * names a planned flow the copy did not write.
 */
export function flowReferencesOf(item: unknown): FlowReference[] {
    const out: FlowReference[] = [];
    const walk = (v: unknown, site: ReferenceSiteNoun | undefined, at: string): void => {
        if (typeof v === 'string') {
            if (site === 'flow') out.push({ flow: v, at });
            return;
        }
        if (Array.isArray(v)) {
            v.forEach((element, i) => walk(element, site, `${at}[${i}]`));
            return;
        }
        if (!v || typeof v !== 'object') return;
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
            const path = at ? `${at}.${k}` : k;
            // A record keyed under a flow site is keyed by flow name.
            if (site === 'flow') out.push({ flow: k, at: path });
            if (CAPABILITY_REFERENCE_KEYS.has(k)) continue;
            walk(val, referenceSiteAt(v as Record<string, unknown>, k, site), path);
        }
    };
    walk(item, undefined, '');
    return out;
}

/**
 * [#44489] Every permission set an item of `type` names at a site its schema
 * declares ({@link DECLARED_REFERENCE_PROPERTIES}), and where: a position's
 * `permissionSets`, a delegate's allowlist, a book's audience. Pure; names are
 * reported as spelled, whatever sets exist. `duplicatePackage` reads it on each
 * source body to take back a copy that names a set the copy did not write.
 */
export function permissionSetReferencesOf(type: string, item: unknown): Array<{ set: string; at: string }> {
    const targets = REFERENCE_PROPERTY_TARGETS_BY_TYPE.get(pluralToSingular(String(type)));
    const out: Array<{ set: string; at: string }> = [];
    const walk = (v: unknown, named: boolean, at: string): void => {
        if (typeof v === 'string') {
            if (named) out.push({ set: v, at });
        } else if (Array.isArray(v)) {
            v.forEach((element, i) => walk(element, named, `${at}[${i}]`));
        } else if (v && typeof v === 'object') {
            for (const [k, val] of Object.entries(v)) {
                walk(val, DECLARED_REFERENCE_PROPERTIES.has(k) && targets?.get(k) === 'permission', at ? `${at}.${k}` : k);
            }
        }
    };
    if (targets) walk(item, false, '');
    return out;
}

/**
 * [#35157] The keys a body names capabilities under: a permission set GRANTS
 * them (`systemPermissions`) and a resource REQUIRES them
 * (`requiredPermissions` — on an object, a field, an app and its navigation, an
 * action, a flow, a list view, a dashboard, a record block; a `string[]`, or on
 * an object a `{ read, create, update, delete }` map of them). Their values are
 * capability names and nothing else, so each entry goes to the capability
 * rename, never to the generic walk: a name the package declares takes the
 * capability rename alone, and any other name takes the object-name pass, so
 * an undeclared token spelled with a renamed object's name follows the object.
 */
const CAPABILITY_REFERENCE_KEYS: ReadonlySet<string> = new Set(['systemPermissions', 'requiredPermissions']);

/**
 * [#35157] The third place a body names a capability: a predicate that hides a
 * component unless the viewer holds one, `current_user.hasCapability('<name>')`
 * (`PageComponentSchema.visibleWhen`, `packages/spec/src/ui/page.zod.ts`, which
 * teaches writing it "with the name the gated action's `requiredPermissions`
 * declares"). A quoted literal argument only; any other argument is an
 * expression this engine does not evaluate, and it is left as written.
 */
const HAS_CAPABILITY_CALL = /(\bhasCapability\(\s*)(['"])([^'"\\]*)\2/g;

/**
 * A row whose name is qualified by its object, `<object>.<key>`: a `view` item
 * (`ViewItemNameSchema`) or a `form` item (ADR-0159 D3, `FormSchema`: "a form
 * whose name is OBJECT.KEY", its prefix its `object`).
 */
function isQualifiedViewName(type: string, name: unknown): name is string {
    const singular = pluralToSingular(String(type));
    return (singular === 'view' || singular === 'form') && typeof name === 'string' && name.includes('.');
}

/** A body's `fields` record keys, when it has one. */
function fieldKeysOf(body: unknown): string[] {
    const fields = (body as { fields?: unknown } | null | undefined)?.fields;
    return fields && typeof fields === 'object' && !Array.isArray(fields) ? Object.keys(fields) : [];
}

/**
 * Plan the rename of one package into `targetNamespace`, over every item the
 * copy writes. Pure: the same input answers the same rename.
 */
export function planNamespaceRename(input: NamespaceRenameInput): NamespaceRename {
    const { sourcePackageId, sourceNamespace: sourceNs, targetNamespace: targetNs, items } = input;
    const again = `then ${input.retryVerb} again`;

    // Rows other than objects and qualified view items (each below) are
    // renamed by the source-prefix swap alone; a name without the prefix
    // keeps it (the docblock re-namespaces OBJECT names).
    const renameName = (name: string): string =>
        sourceNs && typeof name === 'string' && name.startsWith(`${sourceNs}_`)
            ? `${targetNs}_${name.slice(sourceNs.length + 1)}`
            : name;

    // ⭐ EVERY OBJECT GETS A NAME IN THE TARGET NAMESPACE (ADR-0070 D4, read
    // with ADR-0129 D2). An object name IS its table name and its registry
    // key, so a copy that keeps the source's name is a second claim on the
    // source's object: before PR #23510 it stored a target row the registry
    // refused, over the source's table, and after it the copy failed with
    // the ADR-0029 D9.9 ownership prescription, which names no way out for
    // a duplicate. ADR-0129 D2 says what the name is: every object a
    // package defines is `${namespace}_${shortName}`, and the prefix rule's
    // own prescription for a name that lacks the prefix
    // (`validateObjectNamespacePrefix`) is "rename it to
    // `${namespace}_${name}`". The copy is a NEW object, so that rename
    // costs nothing here — while renaming the SOURCE object would move its
    // table. A prefixed name swaps the source prefix for the target's;
    // a name WITHOUT the source prefix (a direct-publish save stored
    // before that door read the prefix rule — #24547 — or a package that
    // had no namespace) takes the target prefix in front of its whole name.
    //
    // ⛔ REFUSED, NEVER RE-INVENTED: when that name is already claimed — by
    // the copy of a prefixed sibling (`ticket` and `iojn_ticket` both name
    // `iojn2_ticket`) or by an object the source package holds — the object
    // is refused before anything is written for it, at its own name, with
    // the rename that clears it. A second invented name (a numeric suffix, a
    // third prefix) would be a name nobody wrote.
    const objectNames = new Set<string>(
        items.filter((item) => item?.type === 'object' && typeof item.name === 'string').map((item) => item.name),
    );
    const renameMap = new Map<string, string>();
    const prefixed: string[] = [];
    const unprefixed: string[] = [];
    for (const name of objectNames) {
        if (sourceNs && name.startsWith(`${sourceNs}_`)) prefixed.push(name);
        else unprefixed.push(name);
    }
    for (const name of prefixed) {
        const nn = renameName(name);
        if (nn !== name) renameMap.set(name, nn);
    }
    // Every name a prefixed object's copy takes (itself, when the target
    // namespace IS the source's), and every name the source holds.
    const claimedBy = new Map<string, string>(prefixed.map((name) => [renameName(name), name]));
    const refusedObjects = new Map<string, string>();
    for (const name of unprefixed) {
        const nn = `${targetNs}_${name}`;
        const holder = claimedBy.get(nn) ?? (objectNames.has(nn) ? nn : undefined);
        if (holder !== undefined) {
            const lacks = sourceNs
                ? `lacks the '${sourceNs}_' prefix of package '${sourcePackageId}' (ADR-0129 D2: `
                    + 'every object a package defines carries its namespace as a name prefix)'
                : `carries no namespace prefix (package '${sourcePackageId}' declares no namespace)`;
            const taken = holder === nn
                ? `'${nn}' is an object package '${sourcePackageId}' already holds`
                : `'${nn}' is already the copy name of object '${holder}'`;
            refusedObjects.set(
                name,
                `Object '${name}' is not copied: its name ${lacks}, so its copy is named '${nn}' in `
                    + `namespace '${targetNs}', and ${taken}. Rename '${name}' on the source to `
                    + `${sourceNs ? `a '${sourceNs}_' name` : 'a name'} no other object in the package uses, `
                    + `${again}.`,
            );
            continue;
        }
        renameMap.set(name, nn);
        claimedBy.set(nn, name);
    }

    // Longest-first, identifier-boundary rewrite so `iojn_task` never corrupts
    // `iojn_task_log`, and `iojn_x` inside `record.iojn_x`/`iojn_x.view` matches.
    // Prefixed names only: a prefixed name is distinctive enough to find in
    // free text, a bare one is not (below).
    //
    // ⭐ THE BOUNDARY HOLDS ON BOTH SIDES. With the right side alone, a
    // name that merely ENDS in an object's name was rewritten inside it:
    // the field `x_iojn_task` came out `x_iojn2_task` — its `name` and every
    // value naming it — while its `fields` key stayed, so the copy's key
    // and `name` disagreed. `x_iojn_task` is another identifier, never the
    // object: `renameName` swaps the source prefix only at the START of a
    // name, and this rewrite now matches only a whole identifier too.
    //
    // ⭐ A PREFIXED NAME THAT IS ALSO A FIELD KEY IS NOT DISTINCTIVE. When a
    // package object declares a field keyed like a prefixed package object
    // (`fields.iojn_customer` beside the object `iojn_customer`), a free-text
    // value spelled that way may name the field — a list view's `columns`,
    // a form's `sections[].fields` — and the field keeps its key. Renaming
    // it as the object copied a column or form field the copy does not
    // have. Such a name is treated as a bare name is: rewritten only at an
    // object-reference property (below), never in free text.
    const fieldKeys = new Set<string>();
    for (const item of items) {
        if (item?.type !== 'object') continue;
        for (const key of fieldKeysOf(item.body)) fieldKeys.add(key);
    }
    const olds = prefixed
        .filter((name) => renameMap.has(name) && !fieldKeys.has(name))
        .sort((a, b) => b.length - a.length);
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = olds.length
        ? new RegExp(`(?<![A-Za-z0-9_])(${olds.map(esc).join('|')})(?![A-Za-z0-9_])`, 'g')
        : null;
    // ⭐ A VIEW ITEM'S NAME FOLLOWS ITS OBJECT. A view row's qualified name
    // is `<object>.<viewKey>` (`ViewItemNameSchema`,
    // `packages/spec/src/ui/view.zod.ts`: "the object can be recovered from
    // the prefix, so the registry key never collides across objects"), so
    // its object part takes exactly the rename its `object` property takes
    // — `renameMap`, whole — and its view key is left as stored:
    // `ticket.board` copies as `iojn2_ticket.board` beside the body's
    // `object: 'iojn2_ticket'`. The source-prefix swap (`renameName`)
    // reached a prefixed object's items only: a bare object's item kept
    // `ticket.board`, a name the source's item still holds, so a by-name
    // read naming no package served the source and the copy was shadowed.
    // The swap also moved an item of an object OUTSIDE the package that
    // carries the source prefix (`iojn_ext.board` → `iojn2_ext.board`)
    // while its `object` stayed `iojn_ext`. An object this copy does not
    // rename keeps its items' names.
    //
    // A `form` item's name is qualified the same way (ADR-0159 D3), so it
    // follows its object by the same rule: `ticket.entry` copies as
    // `iojn2_ticket.entry` beside the body's `object: 'iojn2_ticket'`, the
    // only name `FormSchema` accepts for that object.
    //
    // A value that IS such a name, whole, follows the item: a form action's
    // `target` (`<object>.<viewKey>`) kept `ticket.entry`, so the copy's
    // button opened the SOURCE's form, on the source's object. Whole values
    // only, and only names of the view items this copy renames — a bare
    // object's name is never rewritten inside free text (below).
    const qualifiedViewCopyName = (name: string): string => {
        const dot = name.indexOf('.');
        const renamed = renameMap.get(name.slice(0, dot));
        return renamed !== undefined ? `${renamed}${name.slice(dot)}` : name;
    };
    const viewItemRenames = new Map<string, string>();
    for (const item of items) {
        if (!isQualifiedViewName(item?.type, item?.name)) continue;
        const renamed = qualifiedViewCopyName(item.name);
        if (renamed !== item.name) viewItemRenames.set(item.name, renamed);
    }
    // ⭐ AT AN OBJECT-REFERENCE PROPERTY, A NAME IS REWRITTEN WHOLE — the
    // only place a BARE name is rewritten. Measured: putting `ticket` in the
    // free-text rewrite above turns "A support ticket raised by a customer"
    // into "A support iojn2_ticket raised …", and the same match renames the
    // value of a lookup FIELD called `ticket` (`fields.ticket.name`). So a
    // value is rewritten only where it sits under a property that names an
    // object — the derived site index (`REFERENCE_SITES`, target `object`:
    // `reference`, `object`, `objectName`, `objects`, …), read by property
    // wherever it occurs in any item, because flow node configs (`config.
    // objectName`) are declared by node descriptors the index does not
    // walk — and only when it equals a renamed name exactly, in the four
    // shapes a name arrives in there: a string, an array element, a record
    // KEY (`permission.objects` is keyed by object name) or a `.name`. The
    // record key holds for prefixed names too: a copied permission set
    // otherwise kept `objects.<source object>`, a grant on the SOURCE.
    //
    // ⛔ REFUSED, NEVER MERGED: at a reference site, a renamed name can
    // meet a name the item already holds there — the source also names
    // the object the copy is about to be called (`dupdst_customer`, an
    // object outside the package or not yet created) beside its own
    // (`dupsrc_customer`). Two record KEYS that land on one key keep only
    // the last entry: a permission set's `objects` dropped a grant (and
    // the copied object could gain edit and delete its source never gave
    // it), a translation's `objects` dropped a label. Two array ELEMENTS
    // that land on one name bind it twice: a hook's handler ran twice per
    // event on the copied object. So every such meeting is recorded in
    // `collisions` — the path, the name that moved, the name it met — and
    // the item is refused before anything is written for it. `renameMap` is
    // one-to-one, so a meeting is always a renamed name and a name this copy
    // does not rename; an element the source itself repeats is copied as
    // stored.
    // [#35157] ⭐ A COPIED CAPABILITY TAKES THE TARGET NAMESPACE, AND EVERY
    // GRANT AND REQUIREMENT OF IT IN THE COPY FOLLOWS. A capability's name is
    // ONE per deployment — the runtime matches a grant to a requirement by
    // string, whichever package declared it (`missingCapabilities`,
    // `@objectstack/core`) — so two copies of one app that kept the source's
    // capability names would share one gate: a holder of either copy's set
    // would pass both copies' actions. The name a package gives its own
    // capability carries its namespace, `<ns>.<name>` or `<ns>_<name>`; the
    // copy swaps that prefix for the target's, as an object name's prefix is
    // swapped, and rewrites the name wherever the copy's bodies grant or
    // require it ({@link CAPABILITY_REFERENCE_KEYS}). A capability the
    // package declares without its prefix keeps its name — no rule says what
    // its prefix is. A name the package does NOT declare (a platform
    // capability, another package's) never takes the capability rename: it
    // takes the object-name pass, as every string did before #35157, so it
    // keeps its name unless it is spelled with a renamed object's name, and
    // then it follows the object.
    //
    // The name is rewritten in the three places a body names a capability —
    // the two keys above, and a `hasCapability('<name>')` predicate
    // ({@link HAS_CAPABILITY_CALL}) — and there the object-name pass below
    // never touches a name the package declares, so a capability named after
    // a renamed object (`crm.crm_invoice.void`) is ONE name in the copy, the
    // declaration's, never a second one the object pass would invent. A name
    // the package does not declare still takes the object-name pass there.
    //
    // ⛔ A SHARED GATE IS REFUSED (`sourceStaysInstalled`). When the source
    // stays installed beside the copy (`duplicatePackage`), a declared
    // capability the copy does not rename — it carries no source prefix, or
    // its copy name is refused below — is held by the source already: the save
    // door refuses the copy's declaration, and an item of the copy that grants
    // or requires it would pass on the SOURCE's gate. So every such item is
    // refused at its own name, with the rename that clears it. The unmanaged
    // import keeps such a name: its source is not installed, and when a
    // package does hold the name the save door refuses the declaration and
    // the import, all or nothing, refuses with it.
    //
    // ⛔ REFUSED, NEVER RE-INVENTED: a copy name another capability of the
    // package already holds would merge two gates into one, so that
    // capability is refused at its own name.
    const capabilityNames = new Set<string>(
        items.filter((item) => isCapabilityType(item?.type) && typeof item.name === 'string').map((item) => item.name),
    );
    const capabilityRenames = new Map<string, string>();
    const refusedCapabilities = new Map<string, string>();
    if (sourceNs && targetNs !== sourceNs) {
        for (const name of capabilityNames) {
            const sep = name.startsWith(`${sourceNs}.`) ? '.' : name.startsWith(`${sourceNs}_`) ? '_' : undefined;
            if (sep === undefined) continue;
            const nn = `${targetNs}${sep}${name.slice(sourceNs.length + 1)}`;
            if (capabilityNames.has(nn)) {
                refusedCapabilities.set(
                    name,
                    `Capability '${name}' is not copied: its copy name in namespace '${targetNs}' is '${nn}', a `
                        + `capability package '${sourcePackageId}' already declares, so the copy would merge two `
                        + `gates into one. Rename '${name}' or '${nn}' on the source, ${again}.`,
                );
                continue;
            }
            capabilityRenames.set(name, nn);
        }
    }
    // Why a declared capability keeps the source's name, for each one that does.
    const sharedCapabilities = new Map<string, string>();
    if (input.sourceStaysInstalled) {
        for (const name of capabilityNames) {
            if (capabilityRenames.has(name)) continue;
            sharedCapabilities.set(name, refusedCapabilities.has(name)
                ? `its copy name in namespace '${targetNs}' is a capability the package already declares`
                : !sourceNs
                    ? 'the package declares no namespace, so no prefix marks the name as the package\'s'
                    : targetNs !== sourceNs
                        ? `it carries no '${sourceNs}.' or '${sourceNs}_' prefix to swap for '${targetNs}'`
                        : 'the copy keeps the source\'s namespace');
        }
    }
    // The capability names one `rewrite` call met, for the shared-gate refusal.
    let capabilitiesNamed: Set<string> | undefined;
    // A name the package DECLARES takes the capability rename alone, never the
    // object-name pass, so its declaration and every reference agree. Any
    // other name is the object-name pass's, as it was before #35157: an
    // undeclared token spelled with a renamed object's name
    // (`crm_invoice.void`) follows the object in the grant, the requirement
    // and the predicate alike, so each copy keeps a gate of its own.
    const renameCapability = (name: string): string => {
        capabilitiesNamed?.add(name);
        if (capabilityNames.has(name)) return capabilityRenames.get(name) ?? name;
        return re ? name.replace(re, (m) => renameMap.get(m) ?? m) : name;
    };
    const renameCapabilityList = (list: unknown): unknown =>
        Array.isArray(list)
            ? list.map((entry) => (typeof entry === 'string' ? renameCapability(entry) : entry))
            : list;
    const rewriteCapabilityValue = (val: unknown): unknown =>
        Array.isArray(val)
            ? renameCapabilityList(val)
            : val && typeof val === 'object'
                ? Object.fromEntries(Object.entries(val as Record<string, unknown>)
                    .map(([op, list]) => [op, renameCapabilityList(list)]))
                : val;

    // [#38595] ⭐ A FLOW NAME FOLLOWS THE FLOW, AS AN OBJECT NAME FOLLOWS THE
    // OBJECT. A package flow is copied under the prefix swap (`crm_child` →
    // `crm2_child`), and a flow is called by name: a `subflow` step's
    // `config.flowName`, a flow action's `target`. Left as written, the copy's
    // step called `crm_child` — a flow no copy holds, so every run failed, or,
    // with the source package still installed, the SOURCE's flow. So every
    // value that names a flow this copy renames is rewritten to the copy's
    // name, whole and only whole, at a flow reference site: the derived index's
    // `flow` sites (`REFERENCE_SITES`, target `flow`: `flowName`, a
    // translation's `flows` keys), read by property wherever it occurs, as the
    // object sites are, since a node config is declared by a node descriptor
    // the index reaches only through that property. A flow the package does
    // not hold, or one the prefix swap keeps (no source prefix), is not
    // renamed, so every name of it stays as written. A name that is not a
    // renamed flow's falls through to the rules every string takes, so
    // nothing that read the same before reads differently now.
    //
    // ⛔ REFUSED, NEVER MERGED, exactly as at an object site: a renamed flow
    // name meeting one the item already holds there (a translation's `flows`
    // keyed by both `crm_child` and `crm2_child`) is a collision.
    //
    // [#38644] ⭐ AND SO FOR EVERY TYPE THE INDEX ANSWERS. A dashboard, a page
    // and a report are copied under the prefix swap too, and are opened by
    // name — an app's navigation `dashboardName` / `pageName` / `reportName`,
    // a translation's `dashboards` / `pages` / `reports` keys. Left as
    // written, the copy's menu opened the SOURCE's items and its labels
    // translated them. So the flow rule above is the rule of every target type
    // of the derived index ({@link REFERENCE_PROPERTY_TARGETS}): at a site
    // naming type T, a value equal to the name of one of this copy's T items
    // takes that item's copy name ({@link copyName}), whole and only whole,
    // and a name the copy does not rename (another package's item, one the
    // swap keeps) stays as written. Objects keep `renameMap`, the map every
    // other object rule reads. The same collision refusal holds at every site.
    type ReferenceSiteRename = { readonly noun: ReferenceSiteNoun; readonly renames: ReadonlyMap<string, string> };
    const OBJECT_SITE: ReferenceSiteRename = { noun: 'object', renames: renameMap };
    const NO_RENAMES: ReadonlyMap<string, string> = new Map();
    // Read lazily: `copyName` is declared below, and no site is asked for before `rewrite`.
    let siteRenames: Map<string, ReferenceSiteRename> | undefined;
    const siteFor = (noun: ReferenceSiteNoun): ReferenceSiteRename => {
        if (noun === 'object') return OBJECT_SITE;
        if (siteRenames === undefined) {
            const byType = new Map<string, Map<string, string>>();
            for (const item of items) {
                if (typeof item?.name !== 'string' || typeof item.type !== 'string') continue;
                const singular = pluralToSingular(item.type);
                if (singular === 'object') continue;
                const nn = copyName(item.type, item.name);
                if (nn === item.name) continue;
                const renames = byType.get(singular) ?? new Map<string, string>();
                renames.set(item.name, nn);
                byType.set(singular, renames);
            }
            siteRenames = new Map([...byType].map(([type, renames]) => [type, { noun: type, renames }]));
        }
        return siteRenames.get(noun) ?? { noun, renames: NO_RENAMES };
    };
    // The site of `node[key]` — {@link referenceSiteAt}, the one answer
    // `flowReferencesOf` reads too (the hand-written flow sites included, and
    // the connector sites, read off the walked item's type and `at`) —
    // with the renames it applies.
    // [#38945] The type of the item `rewrite` is walking, so a property the
    // index lists under two targets, or a producer declares, resolves by that
    // type's own sites.
    let rewritingType: string | undefined;
    // [#44489] Whether that item keeps the permission sets it names at a declared site.
    let keepsDeclaredSets = false;
    const siteOf = (node: Record<string, unknown>, key: string, inherited: ReferenceSiteRename | undefined, at: string): ReferenceSiteRename | undefined => {
        const noun = referenceSiteAt(node, key, inherited?.noun, rewritingType, at);
        if (keepsDeclaredSets && noun === 'permission' && DECLARED_REFERENCE_PROPERTIES.has(key)) return undefined;
        return noun === undefined ? undefined : siteFor(noun);
    };

    type ReferenceCollision = { at: string; shape: 'key' | 'entry'; noun: ReferenceSiteNoun; moved: string; met: string };
    const deepRewrite = (v: any, collisions: ReferenceCollision[], site?: ReferenceSiteRename, at = ''): any => {
        if (typeof v === 'string') {
            const whole = site ? site.renames.get(v) : undefined;
            if (whole !== undefined) return whole;
            const viewItem = viewItemRenames.get(v);
            if (viewItem !== undefined) return viewItem;
            const objectPass = (text: string): string => (re ? text.replace(re, (m) => renameMap.get(m) ?? m) : text);
            // A `hasCapability('<name>')` argument is a capability name and
            // goes to `renameCapability`: a name the package declares takes the
            // capability rename alone, never the object pass; any other name
            // takes the object pass there.
            let out = '';
            let last = 0;
            for (const m of v.matchAll(HAS_CAPABILITY_CALL)) {
                out += objectPass(v.slice(last, m.index)) + m[1] + m[2] + renameCapability(m[3]!) + m[2];
                last = m.index! + m[0].length;
            }
            return last === 0 ? objectPass(v) : out + objectPass(v.slice(last));
        }
        if (Array.isArray(v)) {
            const out = v.map((element, i) => deepRewrite(element, collisions, site, `${at}[${i}]`));
            if (site) {
                const firstAt = new Map<string, number>();
                out.forEach((element, i) => {
                    if (typeof element !== 'string') return;
                    const j = firstAt.get(element);
                    if (j === undefined) {
                        firstAt.set(element, i);
                    } else if (v[j] !== v[i]) {
                        collisions.push({ at, shape: 'entry', noun: site.noun, moved: v[i] !== element ? v[i] : v[j], met: element });
                    }
                });
            }
            return out;
        }
        if (v && typeof v === 'object') {
            const o: any = {};
            const from = new Map<string, string>();
            for (const [k, val] of Object.entries(v)) {
                const key = site ? (site.renames.get(k) ?? k) : k;
                const other = from.get(key);
                if (other !== undefined) {
                    collisions.push({ at, shape: 'key', noun: site?.noun ?? 'object', moved: key === k ? other : k, met: key });
                }
                from.set(key, k);
                if (CAPABILITY_REFERENCE_KEYS.has(k)) {
                    o[key] = rewriteCapabilityValue(val);
                    continue;
                }
                const entry = deepRewrite(
                    val, collisions,
                    siteOf(v, k, site, at),
                    at ? `${at}.${k}` : k,
                );
                // ⭐ A RECORD ENTRY'S `name` FOLLOWS ITS KEY. An entry that
                // echoes its key in `name` (an object's field: `fields`
                // keyed by field name) is ONE identity spelled twice, so
                // the name takes the key's rename decision. Outside a
                // reference site a key is never renamed, while the
                // free-text rewrite above renamed a `name` equal to a
                // prefixed object's: the field `iojn_customer` was copied
                // as `fields.iojn_customer.name: 'iojn2_customer'`. The
                // data plane addresses the column by the key, the save
                // door's FLS lint reads the `name`, so a copied permission
                // set's rule on that field was refused at the copy.
                if (typeof (val as any)?.name === 'string' && (val as any).name === k
                    && entry && typeof entry === 'object' && !Array.isArray(entry)) {
                    entry.name = key;
                }
                o[key] = entry;
            }
            return o;
        }
        return v;
    };
    const describeCollision = (c: ReferenceCollision): string =>
        `its \`${c.at}\` ${c.shape} '${c.moved}' follows the copied ${c.noun} to '${c.met}', `
        + `${c.shape === 'key' ? 'a key' : 'an entry'} it already holds there, which this copy does not rename. `
        + (c.shape === 'key'
            ? 'A record keeps one entry per key, so the copy would drop one of the two. '
            : `The copy would name '${c.met}' twice. `)
        + `Remove '${c.moved}' or '${c.met}' on the source, ${again}.`;
    // ⭐ A COPIED PERMISSION SET'S FIELD RULES FOLLOW THE RENAMED OBJECTS.
    // `PermissionSetSchema.fields` is a record keyed `<entity_name>.<field_name>`
    // (`packages/spec/src/security/permission.zod.ts`), and the security
    // plugin reads a set's rules for an object by the key prefix
    // `<object>.` (`PermissionEvaluator.getFieldPermissions`). Left as
    // stored, the copy's rules govern the SOURCE's object and the
    // duplicate's object gets none: a field the source set hides is
    // readable on the copy for whoever holds the copied set.
    //
    // `deepRewrite` cannot carry it: the derived site index reads
    // `permission.fields` as a site naming `field` items (its property
    // spells that type), never an object, and has no arm for a composite
    // key — and widening the index would also change the "Used by" answer
    // it feeds (`findReferencesToMeta`). So this step is keyed on the
    // declared shape — the `fields` record of a copied `permission` item —
    // never on a property name, which would also catch an object's own
    // `fields` (keyed by field name).
    //
    // The split: object and field names are both `^[a-z_][a-z0-9_]*$`, so
    // a key's object part is everything before its FIRST `.`. It is
    // rewritten only when it equals a renamed object name exactly, and the
    // field part is never read — `dupsrc_customer.dupsrc_customer` becomes
    // `dupdst_customer.dupsrc_customer`. A key naming an object outside the
    // package keeps its name.
    //
    // ⛔ REFUSED, NEVER MERGED: when a renamed key equals a key the set
    // already holds (the source also governs an object, outside the
    // package, named like the copy), keeping either rule would silently
    // drop the other, so the set is refused with both keys.
    // `Object.fromEntries` defines own properties, so no key can land on
    // the prototype.
    const rewriteFieldRuleKeys = (fields: Record<string, unknown>): { fields: Record<string, unknown> } | { collision: string } => {
        const out = new Map<string, unknown>();
        const from = new Map<string, string>();
        for (const [key, rule] of Object.entries(fields)) {
            const dot = key.indexOf('.');
            const renamed = dot > 0 ? renameMap.get(key.slice(0, dot)) : undefined;
            const next = renamed === undefined ? key : `${renamed}${key.slice(dot)}`;
            const other = from.get(next);
            if (other !== undefined) {
                const moved = next === key ? other : key;
                return {
                    collision: `its field rule '${moved}' follows object '${moved.slice(0, moved.indexOf('.'))}' `
                        + `to '${next}', a key the set already holds for object `
                        + `'${next.slice(0, next.indexOf('.'))}', which this copy does not rename. `
                        + `Remove '${moved}' or '${next}' on the source, ${again}.`,
                };
            }
            out.set(next, rule);
            from.set(next, key);
        }
        return { fields: Object.fromEntries(out) };
    };

    // [#30794] ⭐ A VIEW NAMED BY ITS OBJECT FOLLOWS THE OBJECT, whole. A view
    // container is named by the object it binds — the unmanaged import names
    // every container so (`deriveViewContainerObject`), and a stored base
    // holds the container under that name — so a view whose name IS a copied
    // object's name takes that object's copy name. For a prefixed object it
    // is the name the prefix swap gave already; for a bare one (`ticket`,
    // copied as `dupdst_ticket`) the swap kept `ticket` while the body's
    // `object` followed the copy, so the copy's container sat under a name
    // the source's container holds — the shadowing the qualified rule above
    // closes for `ticket.board`.
    // An `object_extension` row is named by its target (`listSlotNameOf`), so
    // its copy name is its target's copy name, read off the same map
    // `rewrite` maps `extend` through: the row and its `extend` never part.
    // [#39536] A `picklist_extension` row is named by its target LIST, which is
    // always another package's (a stored package holds no `picklist`: the type
    // is not runtime-creatable), so the copy extends the same list under the
    // same name: the row and its `extend` never part.
    const copyName = (type: string, name: string): string =>
        pluralToSingular(String(type)) === 'picklist_extension'
            ? name
            : type === 'object' || pluralToSingular(String(type)) === 'object_extension'
            ? (renameMap.get(name) ?? name)
            : isCapabilityType(type)
                ? (capabilityRenames.get(name) ?? name)
            : isQualifiedViewName(type, name)
                ? qualifiedViewCopyName(name)
                : isViewType(type) && renameMap.has(name)
                    ? renameMap.get(name)!
                    : renameName(name);

    const nounOf = (type: string): string => {
        const singular = pluralToSingular(String(type));
        return singular === 'permission'
            ? 'Permission set'
            : `${singular.charAt(0).toUpperCase()}${singular.slice(1)}`;
    };

    return {
        sourceNamespace: sourceNs,
        targetNamespace: targetNs,
        objectRenames: renameMap,
        objectRefusal: (name) => refusedObjects.get(name),
        copyName,
        copyNameRefusal(type, name) {
            const next = copyName(type, name);
            if (next === name) return undefined;
            const noun = nounOf(type);
            const remedy = `Name a shorter \`targetNamespace\`, or shorten '${name}' on the source, ${again}.`;
            if (!METADATA_ITEM_NAME_PATTERN.test(next)) {
                return `${noun} '${name}' is not copied: its copy name '${next}' in namespace '${targetNs}' is not a `
                    + 'legal metadata item name (lowercase snake_case segments, joined by dots). '
                    + `Rename '${name}' on the source, ${again}.`;
            }
            if (type === 'object' && next.length > OBJECT_TABLE_IDENTIFIER_LIMIT) {
                return `${noun} '${name}' is not copied: its copy name '${next}' in namespace '${targetNs}' is `
                    + `${next.length} characters, over the ${OBJECT_TABLE_IDENTIFIER_LIMIT}-character storage `
                    + 'identifier limit of the table an object name names. ' + remedy;
            }
            if (next.length > METADATA_ITEM_NAME_STORAGE_LIMIT) {
                return `${noun} '${name}' is not copied: its copy name '${next}' in namespace '${targetNs}' is `
                    + `${next.length} characters, over the ${METADATA_ITEM_NAME_STORAGE_LIMIT}-character limit of `
                    + 'the column that stores an item name. ' + remedy;
            }
            return undefined;
        },
        rewrite(type, name, item) {
            const singular = pluralToSingular(String(type));
            const capabilityRefusal = singular === 'capability' ? refusedCapabilities.get(name) : undefined;
            if (capabilityRefusal !== undefined) return { refusal: capabilityRefusal };
            const shared = singular === 'capability' ? sharedCapabilities.get(name) : undefined;
            if (shared !== undefined) {
                return {
                    refusal: `Capability '${name}' is not copied: ${shared}, so the copy would declare the name `
                        + `package '${sourcePackageId}' still declares, and the two would share one gate. `
                        + `Rename '${name}' on the source to a '${sourceNs || '<namespace>'}.' name, ${again}.`,
                };
            }
            // [ADR-0150 D7] A position's name has one definition per
            // environment, so a copy beside its installed source defines a
            // position only under a name of its own. An item of the copy that
            // names the position keeps naming the source's.
            if (singular === 'position' && input.sourceStaysInstalled && copyName(type, name) === name) {
                const why = !sourceNs
                    ? 'the package declares no namespace, so no prefix marks the name as the package\'s'
                    : targetNs !== sourceNs
                        ? `it carries no '${sourceNs}_' prefix to swap for '${targetNs}'`
                        : 'the copy keeps the source\'s namespace';
                return {
                    refusal: `Position '${name}' is not copied: ${why}, so the copy would define the name package `
                        + `'${sourcePackageId}' still defines, and a position's name has one definition. `
                        + `Rename '${name}' on the source to a '${sourceNs || '<namespace>'}_' name, ${again}.`,
                };
            }
            const collisions: ReferenceCollision[] = [];
            // Every call starts its own count, so a throw from an earlier one leaves nothing behind.
            const named = new Set<string>();
            capabilitiesNamed = named;
            rewritingType = singular;
            // [#44489] A duplicate rewrites the declared permission sets of an
            // item it renames; an item whose name it keeps is left as it was.
            // The import, whose source is not installed, rewrites both.
            keepsDeclaredSets = input.sourceStaysInstalled === true && copyName(type, name) === name;
            const rewritten = deepRewrite(item, collisions);
            rewritingType = undefined;
            keepsDeclaredSets = false;
            capabilitiesNamed = undefined;
            const sharedNamed = [...named].find((cap) => sharedCapabilities.has(cap));
            if (sharedNamed !== undefined) {
                return {
                    refusal: `${nounOf(type)} '${name}' is not copied: it names capability '${sharedNamed}', which `
                        + `package '${sourcePackageId}' declares and this copy cannot rename (${sharedCapabilities.get(sharedNamed)}), `
                        + 'so the copy would pass on the source\'s gate. '
                        + `Rename '${sharedNamed}' on the source to a '${sourceNs || '<namespace>'}.' name, ${again}.`,
                };
            }
            if (collisions.length > 0) {
                const more = collisions.length - 1;
                return {
                    refusal: `${nounOf(type)} '${name}' is not copied: ${describeCollision(collisions[0]!)}`
                        + (more > 0 ? ` It has ${more} more such collision${more === 1 ? '' : 's'}.` : ''),
                };
            }
            if (rewritten && typeof rewritten === 'object' && !Array.isArray(rewritten)) {
                // [#38709] An `object_extension` body is keyed by `extend` and
                // carries no `name`: `ObjectExtensionSchema` is strict and
                // refuses one (`listSlotNameOf` in
                // `protocol-object-extension-item.ts` reads the row's identity
                // off `extend`). Setting it here refused every copied
                // extension at the save door, for a key nobody wrote.
                // [#39536] …and so is its twin, a `picklist_extension` body
                // (`PicklistExtensionSchema` is strict; `name` is a refused
                // alias of `extend` there).
                if (singular !== 'object_extension' && singular !== 'picklist_extension') rewritten.name = copyName(type, name);
                // ⭐ A COPIED EXTENSION FOLLOWS THE COPIED OBJECT. `extend` names
                // the object the extension merges into; when that object is one
                // this copy renames, the copy's extension extends the copy's
                // object, never the source's. It is read off the SOURCE body and
                // mapped through `renameMap` whole, so a prefixed name the
                // free-text pass above already renamed is not renamed twice,
                // and a bare one (`ticket` → `acme_ticket`), which that pass
                // never reaches, follows too. An object the copy does not hold
                // (a platform object, another package's) is not in the map and
                // keeps its name. The row's name is this same target
                // (`copyName` above reads the same map).
                const extend = (item as { extend?: unknown } | null | undefined)?.extend;
                if (singular === 'object_extension' && typeof extend === 'string') {
                    const target = renameMap.get(extend);
                    if (target !== undefined) rewritten.extend = target;
                }
                if (singular === 'permission' && rewritten.fields
                    && typeof rewritten.fields === 'object' && !Array.isArray(rewritten.fields)) {
                    const result = rewriteFieldRuleKeys(rewritten.fields);
                    if ('collision' in result) {
                        return { refusal: `Permission set '${name}' is not copied: ${result.collision}` };
                    }
                    rewritten.fields = result.fields;
                }
            }
            return { item: rewritten };
        },
        rewriteSeed(item, options) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
            const seed = { ...(item as Record<string, unknown>) };
            const follow = (name: unknown): unknown => (typeof name === 'string' ? renameMap.get(name) ?? name : name);
            if (!options?.objectNamed && 'object' in seed) seed.object = follow(seed.object);
            if (Array.isArray(seed.dependsOn)) seed.dependsOn = seed.dependsOn.map(follow);
            return seed;
        },
    };
}
