// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D1/D2/D10, ADR-0146 D2, ADR-0048 §3.3, ADR-0131 D6, #34226,
 * #34402 ruling A 7666203447] A package's OWN item of a sealed package-scoped
 * type, beside an item of the same name that a package it has no claim on
 * ships.
 *
 * A behavioural or presentation item is `(package, name)` (ADR-0150 D1, the
 * types {@link PACKAGE_SCOPED_TYPES} lists). Two packages with no dependency
 * relation each keep their item of a name "under its own package id"
 * (ADR-0146 D2, "Outside the closure nothing changes"; ADR-0048 §3.3), and
 * installing the second "does not change what any stored reference, overlay,
 * run or URL of the first one means" (ADR-0150 D10). Every item authored at
 * runtime is a stored row bound to a writable package (ADR-0070 D1), so a
 * stored row is the normal form of such an item, not residue.
 *
 * The managed seal (ADR-0131 D6) is about the SHIPPED item: a write that
 * would replace it, or a stored row that would stand in its place, is refused
 * and declined. A package's own item of the name replaces nothing a package
 * ships. So a door that judges "does this write, or this stored row,
 * override a shipped item?" asks {@link isOwnPackageItem}, never the name
 * alone, so that every door that asks answers one verdict per row. The reads,
 * the lists, the boot report and the registry slot (the hydrator lays an own
 * item's row into its own package's slot) ask it; so do the write doors
 * (#34402's write part): the save door's seal, the removal seal, the store
 * intent at save, promote, undo, restore and delete, and the served item's
 * lock face:
 *
 *  - a write is its package's own item when it is addressed to a package
 *    that is no shipper of the name, no shipper's customization pair, does
 *    not MEET a shipper under the type's holders-meet predicate
 *    ({@link packageHoldersMeet}: a co-owner of its namespace, a package with
 *    no namespace, a name the platform requests by its bare spelling), and is
 *    not a dependent of a shipper taking an overridable base item's name
 *    (ADR-0146 D2: that is refused with the rename sentence, and never kept
 *    as "that package's own item");
 *  - a stored row is, in addition, one whose body declares no `overrides`:
 *    a row that declares it customizes a package's item is a customization,
 *    judged by the served-override rule, never an item of its own.
 *
 * Every package that ships the name is judged, never the first found, so the
 * answer is the same in every registration order. `permission` keeps its own
 * holders-meet predicate (#34226). A type that opens an environment overlay
 * (`dashboard`, `report`, `email_template`) is never sealed, so the seal and
 * the write doors never judge it. Its items are `(package, name)` too, so
 * every other reader does ({@link isNameHolderRow}): the holder count of a
 * door naming no package, and [#44110, #44111] the registry slot, which is
 * what a send or a render naming the package resolves over, and the lists.
 */

import { pluralToSingular } from '@objectstack/spec/shared';
import { projectViewForms } from '@objectstack/spec/ui';
import { getOverrideTypeClassification, namespacedHoldersMeet } from '@objectstack/spec/kernel';
import {
    PACKAGE_SCOPED_TYPES,
    appOf,
    bareNameHoldersMeet,
    isBareNameOneHolderType,
    isPairOf,
    isPlatformRequestedReadName,
    packageDependencyClosure,
    type PackageClosureRegistry,
    type PackageScopedType,
} from '@objectstack/metadata-core';
import { permissionSetHoldersMeet } from '@objectstack/core';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { lookupArtifactItem, shippedArtifactsOf, shippingPackagesOf, type ArtifactLookupHost } from './protocol-artifact-lookup.js';
import { ProtocolWriteGatesTables } from './protocol-write-gates-tables.js';

/**
 * The types a package's own item is judged for: every package-scoped type
 * ({@link PACKAGE_SCOPED_TYPES}) the registry does not open to an environment
 * overlay (`allowEnvironmentOverlay`: `dashboard`, `report`,
 * `email_template`, which the seal never judges) and an item of which can be
 * authored at runtime (`allowRuntimeCreate`). A code-only type
 * (`sharing_rule`, `queue`, `assignment_rule`, `picklist`, `api`; `agent` left
 * this class when ADR-0164 D1 opened it to runtime authoring, and `job` when
 * ADR-0153 D11 opened its `pull` form) is left out: no item of it is authored as a stored row, so a stored row of one
 * is never a package's own item, and the reads keep declining it. Derived, so
 * a type that joins the package-scoped list, or a sealed type the static
 * registry does not list (`webhook`, `connector`, `analytics_cube`: the seal
 * reads them as sealed, and the create door admits them), is judged without a
 * code edit.
 */
export const OWN_PACKAGE_ITEM_TYPES: readonly PackageScopedType[] = Object.freeze(
    PACKAGE_SCOPED_TYPES.filter((type) => !ProtocolWriteGatesTables.OVERLAY_ALLOWED_TYPES.has(type)
        && (ProtocolWriteGatesTables.RUNTIME_CREATE_ALLOWED_TYPES.has(type)
            || !ProtocolWriteGatesTables.STATIC_REGISTRY_TYPES.has(type))),
);

/** Is `type` (singular or plural) one {@link OWN_PACKAGE_ITEM_TYPES} lists? */
function ownPackageItemType(type: string): PackageScopedType | undefined {
    const singular = pluralToSingular(type);
    return (OWN_PACKAGE_ITEM_TYPES as readonly string[]).includes(singular) ? singular as PackageScopedType : undefined;
}

/** Is `type` (singular or plural) one whose items {@link isOwnPackageItem} judges? A door gates on it before any row read. */
export function isOwnPackageItemType(type: string): boolean {
    return ownPackageItemType(type) !== undefined;
}

/** Does a stored row's body (a parsed object or its JSON text) declare `overrides`? */
export function declaresOverride(body: unknown): boolean {
    let value = body;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return false;
        }
    }
    if (value === null || typeof value !== 'object') return false;
    const overrides = (value as { overrides?: unknown }).overrides;
    return overrides !== undefined && overrides !== null;
}

/**
 * Is `(type, name)` addressed to `packageId` that package's OWN item, beside
 * items other packages ship: one that overrides no shipped item
 * ({@link overridesShippedItem})? `false` for a type not in
 * {@link OWN_PACKAGE_ITEM_TYPES}, for no package, and, when `body` is given
 * (a stored row's), for a body that declares `overrides`.
 *
 * The read doors pass the row's body. A write door asks it with the address
 * alone: a write that carries `overrides` is judged by the override write
 * gate, which answers for it before any door that asks this. The delete's
 * store intent asks {@link isOwnPackageItemRow} with the row it removes, so a
 * stored row that declares `overrides` keeps the sealed removal.
 */
export function isOwnPackageItem(
    engine: unknown,
    type: string,
    name: string,
    packageId: string | null | undefined,
    body?: unknown,
    shippers?: ReadonlySet<string>,
): boolean {
    const singular = ownPackageItemType(type);
    if (singular === undefined) return false;
    if (typeof packageId !== 'string' || packageId === '') return false;
    if (body !== undefined && declaresOverride(body)) return false;
    return !overridesShippedItem(engine, singular, packageId, name, shippers ?? ownItemShippersOf(engine, singular, name));
}

/**
 * [#42012, #34402 ruling A 7666203447, ADR-0150 D1/D3] The package-scoped
 * types that open an environment overlay (`allowEnvironmentOverlay`:
 * `dashboard`, `report`, `email_template`). The seal never judges them, so
 * {@link OWN_PACKAGE_ITEM_TYPES} leaves them out; their items are still
 * `(package, name)`, so a stored row of one bound to a package that is no
 * shipper of the name, no shipper's pair, meets no shipper and declares no
 * `overrides` is that package's own item, a HOLDER of the name beside the
 * shipper. The holder count of a door naming no package, the registry slot
 * and the lists ask this ({@link isNameHolderRow}); the seal and every write
 * door keep asking {@link isOwnPackageItem}.
 */
const OVERLAY_PACKAGE_ITEM_TYPES: readonly PackageScopedType[] = Object.freeze(
    PACKAGE_SCOPED_TYPES.filter((type) => ProtocolWriteGatesTables.OVERLAY_ALLOWED_TYPES.has(type)),
);

/** The type a holder count judges: {@link OWN_PACKAGE_ITEM_TYPES} or {@link OVERLAY_PACKAGE_ITEM_TYPES}. */
function nameHolderType(type: string): PackageScopedType | undefined {
    const singular = pluralToSingular(type);
    return ownPackageItemType(singular)
        ?? ((OVERLAY_PACKAGE_ITEM_TYPES as readonly string[]).includes(singular) ? singular as PackageScopedType : undefined);
}

/**
 * [#42012] Is `type` (singular or plural) one whose stored rows can hold a
 * name beside the packages that ship it ({@link isNameHolderRow})? Every
 * type {@link isOwnPackageItemType} answers, and the package-scoped types
 * that open an environment overlay.
 */
export function isNameHolderType(type: string): boolean {
    return nameHolderType(type) !== undefined;
}

/**
 * [#42012] Does a stored row make its package a holder of `(type, name)`
 * beside the packages that ship it: {@link isOwnPackageItemRow}'s verdict,
 * judged for {@link isNameHolderType}'s types, so an own item of `dashboard`,
 * `report` or `email_template` counts as a `page`'s does, whatever the
 * registration order. [#44110, #44111] The doors naming no package, the
 * registry slot ({@link takesOwnPackageSlot}) and the lists ask it alike: a
 * holder one of them counted and another did not left the item's own package
 * unable to render its email template, and listed the item under the shipper.
 */
export function isNameHolderRow(
    engine: unknown,
    type: string,
    name: unknown,
    row: { package_id?: unknown; metadata?: unknown } | null | undefined,
    shippers?: ReadonlySet<string>,
): boolean {
    if (row === null || row === undefined || typeof name !== 'string' || name === '') return false;
    const singular = nameHolderType(type);
    if (singular === undefined) return false;
    const packageId = typeof row.package_id === 'string' ? row.package_id : undefined;
    if (packageId === undefined || packageId === '') return false;
    if (declaresOverride(row.metadata ?? {})) return false;
    return !overridesShippedItem(engine, singular, packageId, name, shippers ?? ownItemShippersOf(engine, singular, name));
}

/**
 * [#44111, ADR-0150 D1 bucket 1, ADR-0048 §3.3, ADR-0146 D2] Is a stored
 * `view` row bound to a package, of a name another package ships, that
 * package's OWN published view, which a list wears that package's stamp for?
 *
 * A view's name is a global literal (ADR-0150 D1 bucket 1), not a
 * `(package, name)` address, so a view never joins
 * {@link OWN_PACKAGE_ITEM_TYPES} or {@link isNameHolderType}: those feed the
 * doors that count a name's holders (the read naming no package, which would
 * refuse the name `409`; the save's holder count) and the registry slot, and a
 * literal name keeps one bare slot there (#22057). What a view's row is asked
 * for is only the stamp a list serves it under. Bound to a package, the row
 * overlays that package's view alone (ADR-0048), and where that package ships
 * no view of the name the artifact lookup falls back to the shipper's, so the
 * list served the row under the shipper's `_packageId` and provenance.
 *
 * The row is its package's own view when that package is no shipper of the
 * name, no shipper's customization pair, depends on no shipper (ADR-0146 D2:
 * inside a base's dependency closure an item bearing a base item's name is
 * never that package's own; `view` is an overridable type), is in no
 * shipper's dependency closure and belongs to no shipper's App (ADR-0130 D4:
 * a row bound to the App, or to another package of the App, overlays the view
 * a package composed into that App ships, and the read serves it at that
 * package's address), and its body declares no `overrides` and carries no
 * form (ADR-0159 D7: a stored view that carries a form keeps the address the
 * stored-form census reads it at). Unlike {@link overridesShippedItem}, no namespace
 * is judged: a literal name carries its prefix in itself, so the holders-meet
 * predicate of a `(package, name)` type has no say in it. `false` for any other
 * type, a row bound to no package, and a name no package ships.
 */
export function isOwnViewRow(
    engine: unknown,
    type: string,
    name: unknown,
    row: { package_id?: unknown; metadata?: unknown } | null | undefined,
    shippers?: ReadonlySet<string>,
): boolean {
    if (pluralToSingular(type) !== 'view') return false;
    if (row === null || row === undefined || typeof name !== 'string' || name === '') return false;
    const packageId = typeof row.package_id === 'string' ? row.package_id : undefined;
    if (packageId === undefined || packageId === '' || packageId === 'sys_metadata') return false;
    if (declaresOverride(row.metadata ?? {})) return false;
    if (carriesStoredForm(row.metadata)) return false;
    const shipping = shippers ?? ownItemShippersOf(engine, 'view', name);
    if (shipping.size === 0 || shipping.has(packageId)) return false;
    const installed = installedManifestsOfEngine(engine);
    const registry = (engine as { registry?: PackageClosureRegistry } | null)?.registry;
    const dependencies = dependenciesOf(packageId, registry);
    const app = appOf(packageId, installed);
    return ![...shipping].some((shipper) => isPairOf(packageId, shipper, installed)
        || dependencies.includes(shipper)
        || dependenciesOf(shipper, registry).includes(packageId)
        || (app !== undefined && appOf(shipper, installed) === app));
}

/**
 * [#44111, ADR-0159 D5/D7] Does a stored `view` body carry a form (the
 * container's `form`, a `formViews` entry, a `viewKind: 'form'` item's
 * `config`), or an old form shape the projection cannot read? Such a row is
 * the stored-form ceremony's: its census plans it at the address the read
 * serves it at today, which ruling records fix, so {@link isOwnViewRow} leaves
 * its address as it was.
 */
function carriesStoredForm(body: unknown): boolean {
    let value = body;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return false;
        }
    }
    const projection = projectViewForms(value);
    return projection.forms.length > 0 || projection.unreadable !== undefined;
}

/**
 * [#44111] The one question a list asks of a bound item beside the packages
 * that ship its name: is it its package's own item, which keeps its package's
 * stamp and its own entry? {@link isNameHolderRow} for the `(package, name)`
 * types, {@link isOwnViewRow} for a `view`.
 */
export function isListedOwnItemRow(
    engine: unknown,
    type: string,
    name: unknown,
    row: { package_id?: unknown; metadata?: unknown } | null | undefined,
    shippers?: ReadonlySet<string>,
): boolean {
    return isOwnViewRow(engine, type, name, row, shippers) || isNameHolderRow(engine, type, name, row, shippers);
}

/**
 * [#44110] `items`, a list of one type, with each package's own `dashboard`,
 * `report` or `email_template` placed after the shipped items of its name, and
 * every other item where it was. A reader that takes the first item of a name
 * (an app that holds none of its own, say) so keeps the shipped one it got
 * before the own item was listed, whichever package registered first.
 * [#44111] …and each package's own `view` ({@link isOwnViewRow}): the bare
 * by-name read of a literal name serves the shipped view, so the list names
 * it first too.
 */
export function shippedItemsFirst<T>(engine: unknown, type: string, items: T[]): T[] {
    const view = pluralToSingular(type) === 'view';
    if (!view && (!isNameHolderType(type) || isOwnPackageItemType(type))) return items;
    const stampOf = (item: T) => (item ?? {}) as { name?: unknown; _packageId?: unknown };
    const last = new Map<unknown, number>();
    items.forEach((item, index) => last.set(stampOf(item).name, index));
    // [#44110 N1] The shippers of a name are read once and shared with every
    // row of that name, rather than read again for each repeated name.
    const shippersByName = new Map<string, ReadonlySet<string>>();
    const own = (item: T): boolean => {
        const { name, _packageId } = stampOf(item);
        if (typeof name !== 'string' || name === '') return false;
        let shippers = shippersByName.get(name);
        if (shippers === undefined) {
            shippers = ownItemShippersOf(engine, type, name);
            shippersByName.set(name, shippers);
        }
        return isListedOwnItemRow(engine, type, name, { package_id: _packageId, metadata: item }, shippers);
    };
    const held = new Map<unknown, T[]>();
    const placed: T[] = [];
    items.forEach((item, index) => {
        const { name } = stampOf(item);
        const end = last.get(name) === index;
        if ((!end || held.has(name)) && own(item)) held.set(name, [...(held.get(name) ?? []), item]);
        else placed.push(item);
        if (end) placed.push(...(held.get(name) ?? []));
    });
    return placed;
}

/** {@link isOwnPackageItem} for a stored `sys_metadata` row: its `package_id` column and its body. */
export function isOwnPackageItemRow(
    engine: unknown,
    type: string,
    name: unknown,
    row: { package_id?: unknown; metadata?: unknown } | null | undefined,
    shippers?: ReadonlySet<string>,
): boolean {
    if (row === null || row === undefined || typeof name !== 'string' || name === '') return false;
    const packageId = typeof row.package_id === 'string' ? row.package_id : undefined;
    return isOwnPackageItem(engine, type, name, packageId, row.metadata ?? {}, shippers);
}

/**
 * [#43714] Does a stored row take its OWN package's slot in the registry: the
 * hydration's one question of a bound row? It does when it is that package's
 * own item ({@link isNameHolderRow}: [#44110] an own `dashboard`, `report` or
 * `email_template` included), and, for a `flow`, also when no
 * package ships the name (#42773, ADR-0150 D4): two packages may each store
 * one, and in the one bare slot the last row read dropped the other, so one
 * of the two flows never ran. A row declaring `overrides` is no own item.
 *
 * The flow arm is kept out of {@link isOwnPackageItem}: with no shipper there
 * is nothing the seal or a delete could spare, and those doors keep the
 * verdict they had. It does not ask whether the package is installed: the flow
 * of a package that is not has always run while it is the name's one holder,
 * and an `action` or a `permission` set of one takes its package's slot too.
 */
export function takesOwnPackageSlot(
    engine: unknown,
    type: string,
    name: unknown,
    row: { package_id?: unknown; metadata?: unknown } | null | undefined,
    shippers: ReadonlySet<string>,
): boolean {
    if (isNameHolderRow(engine, type, name, row, shippers)) return true;
    return ownPackageItemType(type) === 'flow' && shippers.size === 0
        && typeof row?.package_id === 'string' && row.package_id !== ''
        && !declaresOverride(row.metadata);
}

/**
 * The packages that ship `(type, name)`, every one, a disabled package's
 * included: the set {@link isOwnPackageItem} judges a writer against. A door
 * that judges several rows of one name reads it once and passes it to each
 * verdict, rather than have every verdict read it again.
 */
export function ownItemShippersOf(engine: unknown, type: string, name: string): ReadonlySet<string> {
    const lookup: Pick<ArtifactLookupHost, 'engine' | 'lookupArtifactItem' | 'shippingPackagesOf'> = {
        engine: engine as ArtifactLookupHost['engine'],
        lookupArtifactItem: (...a) => lookupArtifactItem.call(lookup, ...a),
        shippingPackagesOf: (...a) => shippingPackagesOf.call(lookup, ...a),
    };
    const shippers = new Set<string>();
    for (const artifact of shippedArtifactsOf.call(lookup, ownPackageItemType(type) ?? type, name)) {
        const packageId = (artifact as { _packageId?: unknown } | null)?._packageId;
        if (typeof packageId === 'string' && packageId !== '') shippers.add(packageId);
    }
    return shippers;
}

/**
 * Do a writing package and a package that ships `(type, name)` MEET, so that
 * the writer's item of the name IS the shipper's item, by the type's own
 * holders-meet predicate, the one its install gate asks:
 * - `permission`: `permissionSetHoldersMeet` (`@objectstack/core`);
 * - a bare-name type (`BARE_NAME_ONE_HOLDER_TYPES`): `bareNameHoldersMeet`
 *   (`@objectstack/metadata-core`, the copy objectql's install gate re-exports);
 * - every other package-scoped type: ADR-0150 D2, co-owners of a namespace
 *   keep a name unique, so two holders meet unless both declare a namespace
 *   and the two differ (`namespacedHoldersMeet`, `@objectstack/spec`).
 * Before any of them: a name the platform requests by its bare spelling
 * (`isPlatformRequestedReadName`, both tables, the platform agents' names
 * included) keeps one holder.
 */
export function packageHoldersMeet(
    type: PackageScopedType,
    writerNamespace: string | undefined,
    shipperNamespace: string | undefined,
    name: string,
): boolean {
    if (type === 'permission') return permissionSetHoldersMeet(writerNamespace, shipperNamespace, name);
    if (isPlatformRequestedReadName(type, name)) return true;
    if (isBareNameOneHolderType(type)) return bareNameHoldersMeet(type, writerNamespace, shipperNamespace, name);
    return namespacedHoldersMeet(writerNamespace, shipperNamespace);
}

/**
 * The registry slice {@link overridesShippedItem} reads: the closure's, and the
 * namespace a multi-package stack declares under the id its own top-level
 * items register with (ADR-0130 D4), which has no package record. Optional: an
 * engine without it answers by the package record alone.
 */
type HolderNamespaceRegistry = PackageClosureRegistry & {
    residualOwnerNamespaceOf?: (id: string) => string | undefined;
};

/**
 * Does an item of `(type, name)` addressed to the package `writer` override
 * an item a package ships? It does when `writer`:
 * - is a shipper's customization pair (ADR-0146: the pair customizes its
 *   base's own items, whatever namespace it declares);
 * - meets a shipper under {@link packageHoldersMeet} (a package meets itself,
 *   so the shipper's own row is judged by that clause);
 * - [ADR-0146 D2] depends on a shipper, and the type is one a declared
 *   override applies to: inside a base's dependency closure, an item bearing
 *   a base item's name is never "that package's own item".
 * An `action` is judged against every package that ships an action of the
 * name, on any object: the seal reads the name, and an override of any of
 * them is sealed. `true` when no shipping package can be read: the seal then
 * judges the name as it always did.
 *
 * [#44079] A holder's namespace is its package record's, and, for an id with
 * no record, the one the stack holding its own items under that id declares:
 * the reading the install's bare-name rule judges by
 * (`BareNamesFacet.bareNameHolderOrStackNamespace`, `@objectstack/objectql`),
 * so for the types of that rule, `permission` and `action` apart (below), an
 * item the install admits beside a stack's own is one the seal admits. The install judges `page`, `app`, `hook`, `book`,
 * `analytics_cube`, `ai_context` and `knowledge_source` by its co-owner rule
 * alone (`namespace-co-owner-names.ts`, the same package), which passes over a
 * holder with no namespace; the seal refuses beside one, a stack's or an
 * ordinary package's.
 * A record always answers for its id, also with none declared. Three readings
 * keep to the record alone. `permission`, as its install gate and its save
 * gate do: a stack's own permission set shares its name with nobody.
 * [#44079 M2] `action`, until #44492 gives a stack's own action a namespace
 * address: were the stack's item read here, a bare call of it would go from a
 * run to `409` with no address to move to (`getNamespaceOwners` lists no
 * stack's own id, and `/actions/NS/global/ACTION` answers 404). So a save of
 * an action beside a stack's keeps today's refusal, as `permission` does, and
 * the account of it follows once #44492 builds the address. And the types the
 * seal never judges ({@link OVERLAY_PACKAGE_ITEM_TYPES}): their saves are not
 * refused, and the holder count of a door naming no package
 * ({@link isNameHolderRow}) keeps the answer it gives beside a stack's item.
 */
function overridesShippedItem(
    engine: unknown, type: PackageScopedType, writer: string, name: string, shippers: ReadonlySet<string>,
): boolean {
    if (shippers.size === 0) return true;
    const registry = (engine as { registry?: HolderNamespaceRegistry } | null)?.registry;
    const readsStackNamespace = type !== 'permission' && type !== 'action' && ownPackageItemType(type) !== undefined;
    const namespaceOf = (packageId: string): string | undefined => {
        const record = registry?.getPackage?.(packageId);
        const namespace = record === undefined && readsStackNamespace
            ? registry?.residualOwnerNamespaceOf?.(packageId)
            : (record?.manifest as { namespace?: unknown } | undefined)?.namespace;
        return typeof namespace === 'string' && namespace !== '' ? namespace : undefined;
    };
    const installed = installedManifestsOfEngine(engine);
    const dependents = getOverrideTypeClassification(type)?.disposition === 'overridable'
        ? dependenciesOf(writer, registry)
        : [];
    return [...shippers].some((shipper) => isPairOf(writer, shipper, installed)
        || packageHoldersMeet(type, namespaceOf(writer), namespaceOf(shipper), name)
        || dependents.includes(shipper));
}

/** The dependency closure of `packageId` (`packageDependencyClosure`), or none when the registry cannot answer. */
function dependenciesOf(packageId: string, registry: PackageClosureRegistry | undefined): readonly string[] {
    try {
        return (packageDependencyClosure(packageId, registry)?.dependencies ?? []).filter((id) => id !== packageId);
    } catch {
        return [];
    }
}
