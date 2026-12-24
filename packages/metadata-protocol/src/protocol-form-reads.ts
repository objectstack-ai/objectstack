// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D5, D6 rule 11] The effective `form` read: the `form` items a
 * caller is served, resolved over BOTH types.
 *
 * Until card ⑤ every first-party form is still an old shape (a `view`
 * container's `form`, a `formViews` entry, a `viewKind: 'form'` item), and a
 * package may move its source to `forms:` while a stored `view` row still
 * stands over the form. So the `form` read is three readings, combined per
 * package address `(package, name)`:
 *
 *  1. **The generic `form` list** — the authored `form` items the registry
 *     holds and the stored `form` rows over them, merged as every type is
 *     merged ({@link ProtocolHost.readFlattenedMetaItems}).
 *  2. **The projection of the served `view` list** — at an address whose
 *     package still authors its form as an old shape, the `view` type
 *     resolves the address today, so the `view` row the served-row order
 *     serves there is the form's body. Each item of the effective `view`
 *     list is projected ({@link projectViewForms}); a projected item is
 *     marked in its envelope ({@link PROJECTED_FORM_SOURCE_KEY}). ⛔ Never
 *     parsed by `FormSchema`: the authored-only refusals do not apply to it.
 *  3. **The cross-type resolution** — at an address whose package authors
 *     the form as a `form` item it has LEFT the `view` type, so the `view`
 *     merge no longer resolves that address. The `form` read asks the
 *     served-row order itself ({@link servedOverlayRowCandidates}), at that
 *     package's address, over the stored rows of both types: the first place
 *     that holds a row of the name decides, a stored `form` row winning over
 *     a stored `view` row at the same place, an item row over a container's
 *     expansion. A `view` row there serves the form it projects; a `view` row
 *     that projects no form at the name (a list, or a body the projection
 *     cannot read) closes the address: nothing is served for the name from
 *     the package (the closed reading, fail-closed). ⛔ "Served" is asked at
 *     each package's address, never taken from the effective `view` list:
 *     one row can be the served row at one package's address and be passed
 *     over at another's.
 *
 * Inside one package and one layer an authored item shadows a projected one
 * of the same name; a package's source item never shadows the projection of
 * a stored row (step 3 runs over the stored rows first).
 *
 * Pure over what the host reads: no write, no registry mutation.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { deriveViewContainerObject } from '@objectstack/spec';
import { anonymousFormIntakeUnavailability, pairsOf, type InstalledManifestLookup } from '@objectstack/metadata-core';
import { DATA_MIGRATION_FLAG_OBJECT, FORM_TYPE_SWITCH_MIGRATION_ID, isDataMigrationFlagVerified, type DataMigrationFlag } from '@objectstack/spec/system';
import { PROJECTED_FORM_SOURCE_KEY, anonymousFormIntakeSlug, formExplicitlyWithdraws, isAggregatedViewContainer, isServedViewItem, projectViewForms, type UnreadableFormBody } from '@objectstack/spec/ui';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { tenancyPostureInForce } from './protocol-authoring-posture-probes.js';
import type { ProtocolHost } from './protocol-host.js';
import { holdsServedOverlayCandidate, servedOverlayRowCandidates } from './protocol-overlay-merge.js';
import { declarationOf, formDoorOf, shippedFormPairOf, type ShippedFormPair } from './protocol-shipped-form-pair.js';
import type { ShipsName } from './suite-moved-overlay.js';
import { storedEntryRow, type StoredOverlayEntry } from './protocol-stored-overlay-types.js';

/** What one stored row holds at a form's name, as the `form` read reads it. */
export type StoredHolding =
    | { readonly kind: 'form'; readonly item: Record<string, unknown> }
    | { readonly kind: 'closed'; readonly reason: 'list' | 'unreadable' };

/** One stored row of either type, with its binding and what it holds per name. */
export interface StoredFormPlace {
    readonly type: 'form' | 'view';
    readonly packageId: string | undefined;
    readonly entry: StoredOverlayEntry;
    /** `item` for a row stored under the name itself, `expansion` for a container that expands it. */
    readonly grain: 'item' | 'expansion';
    readonly holds: ReadonlyMap<string, StoredHolding>;
}

/** The host members the effective `form` read reads. */
export type FormReadHost = Pick<ProtocolHost,
    'engine' | 'readFlattenedMetaItems' | 'readActiveOverlayRows' | 'storedOverlayEntries'
    | 'expandStoredViewContainers' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

const keyOf = (pkg: unknown, name: unknown): string => `${typeof pkg === 'string' ? pkg : ''}\u0000${String(name)}`;

/** The hosts {@link formRequestScope} built, so a scope handed on is never scoped twice. */
const REQUEST_SCOPES = new WeakSet<object>();

/**
 * One request's reading ({@link readInFormRequest}): the scope it built over
 * each host, and whether the request is still reading. Once the request has
 * answered, a scope it built memoizes nothing: a continuation that outlives
 * the request reads the store as any read does.
 */
interface FormRequestReading {
    open: boolean;
    readonly scopes: WeakMap<object, object>;
}

const FORM_REQUEST = new AsyncLocalStorage<FormRequestReading>();

/** The two host members a {@link formRequestScope} replaces. */
type ScopableHost = Pick<FormReadHost, 'readActiveOverlayRows' | 'readFlattenedMetaItems'>;

/**
 * [ADR-0159 D5, D6] Run `read` as ONE request's reading of the two types:
 * every list read and stored-row read inside it, through any of the protocol
 * reads below, shares one {@link formRequestScope} per host. The anonymous
 * form doors read the `view` list, the `form` list, the unreadable bodies and
 * both per-package layers as five protocol calls; inside one reading they read
 * the `view` list once and each type's stored rows once, and each call answers
 * what it answers on its own. The reading ends when `read` settles.
 */
export async function readInFormRequest<T>(read: () => Promise<T>): Promise<T> {
    const reading: FormRequestReading = { open: true, scopes: new WeakMap() };
    try {
        return await FORM_REQUEST.run(reading, read);
    } finally {
        reading.open = false;
    }
}

/**
 * [ADR-0159 D5] ONE request's reading of the two types: the host the `form`
 * read reads through, over which each stored row set (`sys_metadata`, per type
 * and package binding) and each flattened list (per request, audience and
 * layer) is read once, however many of the readings below ask for it.
 *
 * The effective `form` read asks for the same rows more than once by
 * construction: the generic `form` list and step 3 both read the stored `form`
 * rows, and the `view` list and step 3 both read the stored `view` rows. A
 * form door asks the `view` list, the `form` list (which reads the `view` list
 * again), both per-package layers and the unreadable bodies, each over the
 * same stored rows. Read through one scope, the request reads each row set and
 * each list once (measured and pinned in `public-form-reads-once-37709.test.ts`,
 * `@objectstack/rest`). A list read in the scope reads its stored rows through
 * the scope too (`readFlattenedMetaItems`' row reader), so the generic lists
 * and step 3 share one reading of each type's rows.
 *
 * Inside {@link readInFormRequest} the scope is the request's own, shared by
 * every read of that request over the same host; outside one, it is the scope
 * of the one call that built it. ⛔ Never kept across requests (the
 * cross-request row cache is `meta-overlay-cache.ts`, under its own
 * invalidation). Every member the scope does not replace is the host's own,
 * read at call time.
 */
export function formRequestScope<H extends ScopableHost>(host: H): H {
    if (REQUEST_SCOPES.has(host)) return host;
    const reading = FORM_REQUEST.getStore();
    const shared = reading?.scopes.get(host) as H | undefined;
    if (shared !== undefined) return shared;
    const live = (): boolean => reading === undefined || reading.open;
    const rows = new Map<string, Promise<any[]>>();
    const lists = new Map<string, ReturnType<FormReadHost['readFlattenedMetaItems']>>();
    const readActiveOverlayRows: FormReadHost['readActiveOverlayRows'] = (request) => {
        if (!live()) return host.readActiveOverlayRows(request);
        const key = `${request.type}\u0000${request.packageId ?? ''}`;
        let read = rows.get(key);
        if (read === undefined) {
            read = host.readActiveOverlayRows(request);
            rows.set(key, read);
        }
        return read;
    };
    const readFlattenedMetaItems: FormReadHost['readFlattenedMetaItems'] = (request, audience, layer = 'effective') => {
        if (!live()) return host.readFlattenedMetaItems(request, audience, layer);
        const key = JSON.stringify([request.type, request.packageId ?? null, request.names ?? null, request.previewDrafts === true, audience, layer]);
        let read = lists.get(key);
        if (read === undefined) {
            read = host.readFlattenedMetaItems(request, audience, layer, readActiveOverlayRows);
            lists.set(key, read);
        }
        return read;
    };
    const scope = Object.create(host, {
        readActiveOverlayRows: { value: readActiveOverlayRows },
        readFlattenedMetaItems: { value: readFlattenedMetaItems },
    }) as H;
    REQUEST_SCOPES.add(scope);
    reading?.scopes.set(host, scope);
    return scope;
}

/** The scope of the request reading in progress ({@link readInFormRequest}) over `host`, or `host` outside one. */
export function inFormRequestScope<H extends ScopableHost>(host: H): H {
    return FORM_REQUEST.getStore()?.open === true ? formRequestScope(host) : host;
}

/** A listed item's package, as its envelope states it. */
function packageOf(item: unknown): string | undefined {
    const pkg = (item as { _packageId?: unknown } | null)?._packageId;
    return typeof pkg === 'string' && pkg !== '' ? pkg : undefined;
}

/** The base package a stored body declares it overrides, if any. */
function declaredOverrideOf(body: unknown): string | undefined {
    const overrides = (body as { overrides?: unknown } | null)?.overrides;
    const pkg = overrides && typeof overrides === 'object' ? (overrides as { package?: unknown }).package : undefined;
    return typeof pkg === 'string' && pkg !== '' ? pkg : undefined;
}

/**
 * [ADR-0159 D5] What a stored `view` body holds per name: a projected form, or
 * a closing holding (a list at the name, a body the projection cannot read).
 */
function viewHoldings(body: unknown): Map<string, StoredHolding> {
    const out = new Map<string, StoredHolding>();
    const projection = projectViewForms(body);
    for (const form of projection.forms) if (!out.has(form.name)) out.set(form.name, { kind: 'form', item: form });
    for (const list of projection.lists) if (!out.has(list)) out.set(list, { kind: 'closed', reason: 'list' });
    if (projection.unreadable !== undefined) {
        const name = (body as { name?: unknown } | null)?.name;
        if (typeof name === 'string' && name !== '' && !out.has(name)) out.set(name, { kind: 'closed', reason: 'unreadable' });
    }
    return out;
}

/** Read the active stored rows of one type as parsed entries; an unprovisioned store reads none. */
async function storedEntries(host: FormReadHost, type: 'form' | 'view'): Promise<StoredOverlayEntry[]> {
    try {
        const rows = await host.readActiveOverlayRows({ type });
        return rows.length === 0 ? [] : host.storedOverlayEntries({ type }, rows);
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return [];
    }
}

/**
 * [ADR-0159 D5] What one stored `view` row holds per name, under the names
 * the read serves them as: an item row through the projection, a stored
 * container as the items the runtime door expands it to (the same expansion
 * the `view` list serves, {@link FormReadHost.expandStoredViewContainers}).
 * So a member of a named container on another package's object is named
 * `OBJECT.CONTAINER.KEY`, as the `view` list and the doors serve it; from
 * protocol 19 a stored row is read under the name its package's form is
 * served under (`expandUnderOwnName`).
 *
 * THE one naming of a stored row's forms: the `form` read
 * ({@link storedFormPlaces}) and the `form` write's old-shape row removal
 * (`oldShapeFormRowRemovals`) both ask it, so a `form` write removes only
 * the old-shape row that carries that same form.
 */
export function storedViewRowHoldings(
    host: Pick<FormReadHost, 'expandStoredViewContainers'>,
    entry: { readonly data: unknown; readonly packageId: string | undefined },
): Map<string, StoredHolding> {
    if (!isAggregatedViewContainer(entry.data)) return viewHoldings(entry.data);
    const holds = new Map<string, StoredHolding>();
    for (const { item } of host.expandStoredViewContainers('view', [entry])) {
        for (const [name, holding] of viewHoldings(item)) holds.set(name, holding);
    }
    return holds;
}

/** The name a stored `form` row holds: the one its body states, else its row's. */
function storedFormNameOf(entry: StoredOverlayEntry): string | undefined {
    const stated: unknown = entry.data?.name;
    const name = typeof stated === 'string' && stated !== '' ? stated : entry.name;
    return typeof name === 'string' && name !== '' ? name : undefined;
}

/**
 * Every stored row of both types as a {@link StoredFormPlace}: the rows the
 * `form` read resolves over, and the population of the stored-form ceremony
 * (`protocol-stored-form-migration.ts`), so the two read one set.
 */
export async function storedFormPlaces(host: FormReadHost): Promise<StoredFormPlace[]> {
    const places: StoredFormPlace[] = [];
    for (const entry of await storedEntries(host, 'form')) {
        const name = storedFormNameOf(entry);
        if (name === undefined) continue;
        places.push({ type: 'form', packageId: entry.packageId, entry, grain: 'item', holds: new Map([[name, { kind: 'form', item: entry.data }]]) });
    }
    const views = await storedEntries(host, 'view');
    const containers = views.filter((entry) => isAggregatedViewContainer(entry.data));
    for (const entry of views) {
        if (isAggregatedViewContainer(entry.data)) continue;
        places.push({ type: 'view', packageId: entry.packageId, entry, grain: 'item', holds: storedViewRowHoldings(host, entry) });
    }
    for (const container of containers) {
        const projection = projectViewForms(container.data);
        const holds = storedViewRowHoldings(host, container);
        // A container the projection cannot read holds nothing it can name;
        // the doors close the links it names (rule 7), the read serves nothing new.
        if (projection.unreadable !== undefined && holds.size === 0) continue;
        places.push({ type: 'view', packageId: container.packageId, entry: container, grain: 'expansion', holds });
    }
    return places;
}

/** One stored row in a served-row order: the place, what it holds at the name, and the base it overrides. */
export interface OrderedFormRow {
    readonly holding: StoredHolding;
    readonly place: StoredFormPlace;
    readonly overrideOf?: string;
    /**
     * [ADR-0159 D7, ruling record 7254350842] The row is one the read serves
     * at this address although it is stored against another package of the
     * App (`suite-moved-overlay.ts`): `'override'`, a declared override of
     * that package in the App's pair; `'base'`, a row bound to it. Set only
     * when the order is asked with `ships`.
     */
    readonly moved?: 'override' | 'base';
}

/**
 * [ADR-0159 D5, D7-d] Every stored row of `name` at `packageId`'s address, in
 * the served-row order, over both types: the pair's override, then the row
 * bound to the package, then the package-less row
 * ({@link servedOverlayRowCandidates}); at one place a stored `form` row
 * before a stored `view` row, an item row before a container's expansion. The
 * first is the served row ({@link servedFormHolding}); the rest are the rows
 * the stored-form ceremony folds behind it. `packageId` `null` is the
 * environment's own address: the package-less rows alone.
 *
 * `admits`, when given, narrows the places the order is asked over (the
 * ceremony keeps each row to the addresses its binding names). `ships`, when
 * given, asks the order the served `view` list takes with it
 * ({@link servedOverlayRowCandidates}): a stored `view` item row stored
 * against another package of `packageId`'s App is a candidate too, each
 * marked `moved`; a row bound to such a package only when it is the one such
 * row among `places`, as the list's merge serves it. Only an item row of the
 * `view` type is such a candidate: the list serves a container's expansion
 * in its own package's slot, or as a package-less stand-in. The `form` read
 * asks without it, as before.
 */
export function orderedFormRowsAt(
    places: readonly StoredFormPlace[],
    name: string,
    packageId: string | null,
    installed: InstalledManifestLookup,
    admits?: (place: StoredFormPlace) => boolean,
    ships?: ShipsName,
): OrderedFormRow[] {
    const out: OrderedFormRow[] = [];
    const seen = new Set<StoredFormPlace>();
    const address = ships === undefined ? { packageId, servedOverride: true, installed } : { packageId, servedOverride: true, installed, ships };
    for (const candidate of servedOverlayRowCandidates(address)) {
        // Both spellings are read as one: the `form` read parses rows of
        // either spelling of its type, and the spelling decides nothing here.
        if (candidate.spelling === 'other') continue;
        const at = places.filter((place) => !seen.has(place) && place.holds.has(name)
            && (admits === undefined || admits(place))
            && (candidate.moved === undefined || (place.type !== 'form' && place.grain === 'item'))
            && (candidate.packageId === undefined || (place.packageId ?? null) === candidate.packageId)
            && holdsServedOverlayCandidate(candidate,
                { type: place.entry.type, package_id: place.packageId ?? null, metadata: place.entry.data }, installed, ships));
        // Two rows that could each follow the item here: the read serves
        // neither (`mergePackageAwareOverlay`), so neither is a row of this address.
        if (candidate.moved === 'base' && at.length > 1) continue;
        // A stored `form` row wins over a stored `view` row at the same place;
        // an item row over a container's expansion.
        const rank = (place: StoredFormPlace): number => (place.type === 'form' ? 0 : place.grain === 'item' ? 1 : 2);
        for (const hit of [...at].sort((a, b) => rank(a) - rank(b))) {
            seen.add(hit);
            const row: OrderedFormRow = candidate.overrideOf === undefined || candidate.moved === 'base'
                ? { holding: hit.holds.get(name)!, place: hit }
                : { holding: hit.holds.get(name)!, place: hit, overrideOf: candidate.overrideOf };
            out.push(candidate.moved === undefined ? row : { ...row, moved: candidate.moved });
        }
    }
    return out;
}

/**
 * [ADR-0159 D5, rule 11] The stored row the served-row order picks for `name`
 * at `packageId`'s address, over both types: `undefined` when no place holds a
 * row of the name (the package's source item is served). The first row of
 * {@link orderedFormRowsAt}: one order, read by the `form` read and the
 * stored-form ceremony alike.
 */
export function servedFormHolding(
    places: readonly StoredFormPlace[],
    name: string,
    packageId: string,
    installed: InstalledManifestLookup,
): OrderedFormRow | undefined {
    return orderedFormRowsAt(places, name, packageId, installed)[0];
}

/** A projected item, marked and served under `packageId`'s envelope. */
function projectedServed(item: Record<string, unknown>, packageId: string | undefined): Record<string, unknown> {
    const out: Record<string, unknown> = { ...item, [PROJECTED_FORM_SOURCE_KEY]: 'view' };
    if (packageId !== undefined) out._packageId = packageId;
    else delete out._packageId;
    return out;
}

/**
 * [ADR-0159 D7] Which reading of the stored old shapes a `form` read takes.
 *
 * - `'major-19'`, every read that serves or executes a form: the projection
 *   serves no content. A stored old-shape row is never a served item, and
 *   where the served-row order picks one at a package's address nothing of
 *   that name is served from the package while it stands (rule 11's kept
 *   replacement check, "After the major").
 * - `'before-the-switch'`, the readings that identify what the stored old
 *   shapes hold and serve no document from it: what the read served before
 *   the switch, the projected items included. Two readers: the stored-form
 *   census (`listStoredForms`, ADR-0159 D7-c), so that the ceremony moves
 *   exactly the forms served before it; and the public-address clash
 *   judgement of a `form` write (`formAddressClashRefusal`), so that a form a
 *   stored old-shape row holds an address by still holds it.
 */
export type StoredShapeReading = 'major-19' | 'before-the-switch';

/**
 * [ADR-0159 D7] The by-name `view` answer a `view` read serves: every item
 * but a `viewKind: 'form'` one ({@link isServedViewItem}), for which it
 * answers no `item`, which both transports answer `404`: the answer of a name
 * the served `view` list does not hold (`servedViewList`,
 * `protocol-meta-list-reads.ts`). So a list passes, and so does a stored
 * old-shape container, which is served by name as stored, its form members
 * included. A stored `viewKind: 'form'` row at the name is not rewritten and
 * not refused: it is left out of this served answer alone, and every reader
 * of stored forms reads it raw ({@link storedViewRowHoldings},
 * `getViewItemsWithStoredForms`, the layered read). A new envelope: the
 * answer it came from may be a cached one and is never mutated.
 */
export function servedViewItemAnswer<T>(answer: T): T {
    const item = (answer as { item?: unknown } | null | undefined)?.item;
    if (item === undefined || item === null || isServedViewItem(item)) return answer;
    const { item: _item, ...rest } = answer as Record<string, unknown>;
    return rest as T;
}

/**
 * [ADR-0159 D5, D7] The effective `form` list ({@link FormReadHost}): the
 * generic `form` list, the projection of the served `view` list, and the
 * cross-type resolution at each address whose package authors the form as a
 * `form` item. See the module header for the three readings and how they
 * combine, and {@link StoredShapeReading} for what the projection serves.
 */
export async function readEffectiveForms(
    host: FormReadHost,
    request: { type: string; packageId?: string; names?: readonly string[]; previewDrafts?: boolean },
    audience: 'served' | 'execution',
    reading: StoredShapeReading = 'major-19',
): Promise<unknown[]> {
    return (await readEffectiveFormList(host, request, audience, reading)).items;
}

/**
 * {@link readEffectiveForms}, with the envelope of the generic `form` list it
 * read (`type`, the served decorations): the list faces answer it without a
 * second generic read.
 *
 * - **`names` is pushed down** into both generic reads (`GetMetaItemsRequest.names`,
 *   kept once every source is merged): every reading below judges an item by
 *   its own name, and a projected form carries the name of the `view` item it
 *   is read from, so the named items resolve exactly as the whole list would.
 *   The stored rows of step 3 are read whole: a container row's `name` is not
 *   the name its expansion writes, so no row predicate can select them by the
 *   form's name. They are read ONCE per request ({@link formRequestScope}):
 *   step 3 reads the same stored rows of each type the two generic reads read,
 *   so a by-name read reads each type's stored rows once, as a form door does
 *   (measured on the pin, `public-form-reads-once-37709.test.ts`).
 * - **`packageId` is NOT pushed down**, and is applied to the resolved list:
 *   the effective `form` read is resolved per address over both types, and a
 *   list scoped to a package reads another address than its own. Step 1
 *   re-keys a declared `form` override onto its base's address from the
 *   base's projected `view` item, which a list scoped to the pair never holds,
 *   and a `view` list scoped to a package seats the package-less rows in that
 *   package's slots (#21817), which would be projected as the package's own
 *   forms ahead of the served-row order step 3 asks. Filtered after, the
 *   answer at `packageId` is the item the unscoped resolution serves there.
 */
export async function readEffectiveFormList(
    host: FormReadHost,
    request: { type: string; packageId?: string; names?: readonly string[]; previewDrafts?: boolean },
    audience: 'served' | 'execution',
    reading: StoredShapeReading = 'major-19',
): Promise<{ type: string; items: unknown[] } & Record<string, unknown>> {
    // Every reading below reads through one request scope: each stored row set once.
    host = formRequestScope(host);
    // [ADR-0159 D7] Whether a projected item is served (the census's reading only).
    const servesProjection = reading === 'before-the-switch';
    const { packageId: scope, names, ...rest } = request;
    const unscoped = { ...rest, type: 'form', ...(names !== undefined ? { names } : {}) };
    const genericList = await host.readFlattenedMetaItems(unscoped, audience) as { items: unknown[] } & Record<string, unknown>;
    const generic = genericList.items;
    const views = (await host.readFlattenedMetaItems({ ...unscoped, type: 'view' }, audience)).items as unknown[];
    const installed = installedManifestsOfEngine(host.engine);

    // The packages that author a form of each name as a `form` item: the
    // addresses that have left the `view` type (step 3).
    const authored = new Map<string, Set<string>>();
    for (const item of host.engine.registry.listItems('form') as unknown[]) {
        const name = (item as { name?: unknown } | null)?.name;
        const pkg = packageOf(item);
        if (typeof name !== 'string' || pkg === undefined) continue;
        const set = authored.get(name) ?? new Set<string>();
        set.add(pkg);
        authored.set(name, set);
    }
    const leftView = (pkg: string | undefined, name: string): boolean => pkg !== undefined && authored.get(name)?.has(pkg) === true;

    // Step 2: the projection of the served `view` list, per (package, name).
    const projected = new Map<string, Record<string, unknown>>();
    const projectedOrder: string[] = [];
    for (const view of views) {
        const pkg = packageOf(view);
        for (const form of projectViewForms(view).forms) {
            const key = keyOf(pkg, form.name);
            if (projected.has(key)) continue;
            projected.set(key, projectedServed(form, pkg));
            projectedOrder.push(key);
        }
    }

    // Step 1: the generic list, a declared override of a base that ships the
    // name only as an old shape re-keyed to its base: it is the base's item.
    const out = new Map<string, unknown>();
    const order: string[] = [];
    const put = (key: string, item: unknown): void => {
        if (!out.has(key)) order.push(key);
        out.set(key, item);
    };
    const genericByKey = new Map<string, unknown>();
    for (let item of generic) {
        const name = (item as { name?: unknown } | null)?.name;
        if (typeof name !== 'string') continue;
        let pkg = packageOf(item);
        const base = declaredOverrideOf(item);
        if (base !== undefined && pkg !== base && pairsOf(base, installed).includes(pkg ?? '')
            && projected.has(keyOf(base, name))) {
            pkg = base;
            item = { ...(item as object), _packageId: base };
        }
        genericByKey.set(keyOf(pkg, name), item);
    }

    // Step 3 needs the stored rows of both types, read only when an address
    // has left the `view` type.
    let places: StoredFormPlace[] | undefined;
    const placesOf = async (): Promise<StoredFormPlace[]> => (places ??= await storedFormPlaces(host));

    // [D5, one address holds one definition] A package's address that still
    // authors its form as an old shape is resolved by the `view` merge (step
    // 2), and a package-less stored `form` row of the name is in that
    // address's served-row order too. Such a row is judged at each of those
    // addresses below, before it is listed on its own.
    const projectedAddressesOf = new Map<string, string[]>();
    for (const key of projectedOrder) {
        const pkg = packageOf(projected.get(key));
        const name = String(projected.get(key)!.name);
        if (pkg === undefined || genericByKey.has(key) || leftView(pkg, name)) continue;
        projectedAddressesOf.set(name, [...(projectedAddressesOf.get(name) ?? []), pkg]);
    }
    const packagelessFormRows = new Map<string, { key: string; item: unknown }>();

    for (const [key, item] of genericByKey) {
        const name = String((item as { name?: unknown }).name);
        const pkg = packageOf(item);
        if (pkg === undefined && projectedAddressesOf.has(name)) {
            packagelessFormRows.set(name, { key, item });
            continue;
        }
        if (!leftView(pkg, name)) {
            put(key, item);
            continue;
        }
        const served = servedFormHolding(await placesOf(), name, pkg!, installed);
        if (served === undefined || served.place.type === 'form') {
            // No stored row, or a stored `form` row: the generic merge served
            // the same candidate order over the `form` rows alone.
            put(key, item);
            continue;
        }
        // A stored `view` row is the served row at this address. [ADR-0159 D7]
        // Since protocol 19 it serves no content: nothing of the name is served
        // from the package while it stands (rule 11's kept replacement check).
        if (servesProjection && served.holding.kind === 'form') put(key, projectedServed(served.holding.item, pkg));
        // …else the closed reading: nothing is served for the name from the package.
    }
    // A package that authors the form but has no item in the generic list (its
    // item withheld) is not re-introduced here.

    // Step 2's items, where no generic item holds the same address. An
    // authored item shadows a projected one of the same package and name.
    const genericNames = new Set([...genericByKey.values()].map((item) => String((item as { name?: unknown }).name)));
    const standingIn = new Set<string>();
    for (const key of projectedOrder) {
        if (genericByKey.has(key)) continue;
        const item = projected.get(key)!;
        const pkg = packageOf(item);
        const name = String(item.name);
        // An address that has left the `view` type is resolved by step 3.
        if (leftView(pkg, name)) continue;
        // A package-less projection stands in for the addresses of the name
        // that step 1 resolved (they read it as a candidate): never listed twice.
        if (pkg === undefined && genericNames.has(name)) continue;
        // [D5] A package-less stored `form` row of the name: the served-row
        // order at this address decides between it and the `view` row the
        // projection read. A stored `form` row wins over a stored `view` row at
        // the same place, so where the order picks it the address serves its
        // body, under the address's envelope, and the projection is not served.
        const packageless = pkg !== undefined ? packagelessFormRows.get(name) : undefined;
        if (packageless !== undefined) {
            const served = servedFormHolding(await placesOf(), name, pkg!, installed);
            if (served?.place.type === 'form' && served.place.packageId === undefined) {
                put(key, { ...(packageless.item as object), _packageId: pkg });
                standingIn.add(name);
                continue;
            }
        }
        // [ADR-0159 D7] Since protocol 19 a projected item is not served.
        if (servesProjection) put(key, item);
    }
    // …and a package-less `form` row that stood in at no such address is
    // listed as its own item, as the generic list serves it.
    for (const [name, { key, item }] of packagelessFormRows) if (!standingIn.has(name)) put(key, item);

    let items = order.map((key) => out.get(key));
    if (scope !== undefined) items = items.filter((item) => packageOf(item) === scope);
    // The read pushed `names` down; a projection names only what its item names, kept exact here.
    if (names !== undefined) {
        const wanted = new Set(names);
        items = items.filter((item) => wanted.has(String((item as { name?: unknown }).name)));
    }
    return { ...genericList, type: 'form', items };
}

/**
 * [ADR-0159 D3, D7-c; #39393 K4] The way out for a stored `view` row that is a
 * `viewKind: 'form'` item with no `config` object: the flattened form overlay
 * of 18.x (`{ object, viewKind: 'form', type, sections }` at the top level),
 * which a PUT of that shape writes. `undefined` for any other body.
 *
 * The projection ({@link projectViewForms}, the only reader of the old shapes)
 * reads no form out of such a row, so the ceremony has nothing to move. Nor
 * does the upgrade convert it: an overlay may be a partial patch (`sections`
 * supplied by the entry it shadowed), and its name is rarely a form name the
 * D3 rule accepts while the upgrade renames no form (ruled question 2). The
 * way out is to write the form again under an `OBJECT.KEY` name and then to
 * delete the row, in that order: a door that refuses the write leaves the
 * stored form where it was. The write is accepted while the row stands: an
 * unreadable body holds no public address.
 *
 * Which door takes the write depends on the release that serves the database:
 *
 *  - protocol 19 has the `form` door, which saves into a writable package only
 *    and refuses `viewKind`; its view door refuses `viewKind: 'form'`.
 *  - 18.x has no `form` type. Its view door takes the form item, body under
 *    `config`. Where the row already has an `OBJECT.KEY` name, that save
 *    replaces the row itself, so a delete after it would remove the new form.
 *
 * `serving` says what the caller knows ({@link StoredFormServing}), and
 * `row.shipped` that an installed package ships a form of the row's name
 * ({@link shippedFormPairOf}).
 */
export function flattenedFormItemRemedy(
    row: { readonly name: string; readonly packageId?: string; readonly shipped?: ShippedFormPair },
    body: unknown,
    serving: StoredFormServing = 'unknown',
): string | undefined {
    if (!body || typeof body !== 'object' || Array.isArray(body) || isAggregatedViewContainer(body)) return undefined;
    const v = body as Record<string, unknown>;
    if (v.viewKind !== 'form' || (v.config !== null && typeof v.config === 'object' && !Array.isArray(v.config))) return undefined;
    const named = typeof v.object === 'string' && v.object !== '' ? v.object : undefined;
    const object = named ?? 'OBJECT';
    const query = row.packageId !== undefined ? `?package=${row.packageId}` : '';
    const own = row.name.startsWith(`${object}.`) && row.name.length > object.length + 1;
    const target = own ? row.name : `${object}.KEY`;
    const remove = `delete this row (DELETE /api/v1/meta/view/${row.name}${query})`;
    const shipped = own ? row.shipped : undefined;
    const form = `save the form as a form item named '${target}'${formDoorOf(target, named, shipped)} the body is this row's `
        + `own without \`viewKind\`${v.config !== undefined ? ' and `config`' : ''}, its \`name\` '${target}'${named !== undefined ? '' : ' and its `object` the object it edits'}`
        + `${shipped !== undefined ? ` and its ${declarationOf(shipped)}` : ''}. `
        + `Once that save is accepted, ${remove}`;
    const again = (own ? '' : `Point anything that opened '${row.name}' at the new name. `)
        + 'Saving this row again as it is keeps the shape that cannot be read.';
    if (serving !== 'unknown') return `Write the form before you delete anything: ${form}. ${again}${runAgain(serving)}`;
    const view = `PUT /api/v1/meta/view/${target}${query} with the same \`object\`, \`viewKind: 'form'\` and the form body (its \`type\`, \`sections\` and \`sharing\`) under \`config\``;
    const before = own
        ? `${view} replaces this row, so delete nothing`
            + (row.packageId !== undefined ? ` (where '${row.packageId}' refuses the save, name a package that accepts it, then ${remove})` : '')
        : `save the form with ${view}${row.packageId !== undefined ? `, or in a package that accepts saves where '${row.packageId}' does not` : ''}, `
            + `and once that save is accepted, ${remove}`;
    return `Write the form before you delete anything. If the server runs protocol 19, ${form}. `
        + `If it still runs 18.x, which has no form door, ${before}. ${again}${runAgain(serving)}`;
}

/**
 * [#42820] What the printer of a way out knows about the server that will take
 * its steps.
 *
 *  - `'this-server'`: the running server prints the text, so it serves
 *    protocol 19 and only those steps are named.
 *  - `'switched'`: the census is read over a database whose switch is recorded
 *    ({@link storedFormServingOf}). Only a protocol-19 server's steps are
 *    named there too.
 *  - `'unknown'`: the census is read by the protocol-19 CLI over a database an
 *    18.x server may still serve, since a protocol-19 server does not start on
 *    it before the switch, which the row holds (D7-c). Each release's doors are
 *    named, each as its own complete sequence.
 */
export type StoredFormServing = 'this-server' | 'switched' | 'unknown';

/** The census's closing step; the server's own line is no command to run again. */
function runAgain(serving: StoredFormServing): string {
    return serving === 'this-server' ? '' : ' Then run this command again.';
}

/**
 * [ADR-0159 D7; #42820] What the census knows of the server that will take its
 * steps, read from the recorded protocol-19 form switch: the verified
 * `sys_migration` row the upgrade command writes, or the birth marker of a
 * database created on protocol 19. The question the boot guard asks, by the
 * same key and the same predicate. `'unknown'` for a row that is absent or not
 * verified, and for a read that cannot be made or that fails: the census then
 * names both releases' steps, so nothing is concluded from a read that did not
 * answer.
 */
export async function storedFormServingOf(engine: unknown): Promise<Exclude<StoredFormServing, 'this-server'>> {
    const reader = engine as { findOne?: (object: string, query: Record<string, unknown>) => Promise<unknown> } | null | undefined;
    if (typeof reader?.findOne !== 'function') return 'unknown';
    try {
        const row = await reader.findOne(DATA_MIGRATION_FLAG_OBJECT, {
            where: { id: FORM_TYPE_SWITCH_MIGRATION_ID }, context: { isSystem: true },
        }) as DataMigrationFlag | null | undefined;
        if (!row || row.id !== FORM_TYPE_SWITCH_MIGRATION_ID) return 'unknown';
        return isDataMigrationFlagVerified({ ...row, blocking: Number(row.blocking ?? Number.NaN) }) ? 'switched' : 'unknown';
    } catch {
        return 'unknown';
    }
}

/** A stored `view` row whose form content must be corrected by hand, as {@link correctedFormSteps} addresses it. */
export interface CorrectedFormRow {
    readonly name: string;
    readonly packageId?: string;
    /** Whether `packageId` takes no save ({@link acceptsNoSave}): the row can be deleted there, and saved only elsewhere. */
    readonly readOnly?: boolean;
    /** An installed package ships a form of the row's name ({@link shippedFormPairOf}). */
    readonly shipped?: ShippedFormPair;
    /** One form item, or a container that also may serve list views. */
    readonly holds: 'item' | 'container';
    /** The object the form edits, where the body names it. */
    readonly object?: string;
    /** Whether the container serves a list view, which the steps must keep. */
    readonly lists?: boolean;
    /** Whether the row's own name is no name the `form` door accepts, on an item. */
    readonly renames?: boolean;
    /** What to correct in the body, as the end of "the body is …". */
    readonly correction: string;
    /** What to correct in the row itself, as an 18.x view door takes it. */
    readonly correctionInPlace: string;
}

/** Whether a row's package takes no save, by the save door's own two predicates: it is not installed, or it is read-only. */
export function acceptsNoSave(
    host: Pick<ProtocolHost, 'isWritablePackage' | 'uninstalledNamedBaseRefusal'>,
    row: { readonly name: string; readonly packageId?: string },
): boolean {
    return row.packageId !== undefined && (!host.isWritablePackage(row.packageId)
        || host.uninstalledNamedBaseRefusal({ type: 'view', name: row.name, packageId: row.packageId }) !== null);
}

/**
 * How a container lets its forms go once each is saved on its own, keeping the
 * list views it serves. A row whose package takes no save (422
 * `WRITABLE_PACKAGE_REQUIRED`) still takes the delete, so there its lists are
 * saved as their own items first.
 */
export function containerRelease(
    row: { readonly name: string; readonly packageId?: string; readonly readOnly?: boolean }, lists: boolean, listNames = '',
): string {
    const query = row.packageId !== undefined ? `?package=${row.packageId}` : '';
    const remove = `DELETE /api/v1/meta/view/${row.name}${query}`;
    if (!lists) return `delete the container, which serves no list view (${remove})`;
    if (row.readOnly === true) {
        return `save each list view it serves${listNames} as its own item (PUT /api/v1/meta/view/LIST?package=PACKAGE, its \`viewKind: 'list'\` and `
            + `the list under \`config\`), since '${row.packageId}' accepts no save, and then delete the container (${remove})`;
    }
    return `save the container again without its \`form\` and \`formViews\` (PUT /api/v1/meta/view/${row.name}${query} carrying its `
        + `body less those two keys), so its list view(s)${listNames} stay where they are`;
}

/**
 * [ADR-0159 D3, D6 rule 7, D7-c; #42820] The way out for form content a stored
 * `view` row holds and that no door can take as it is: an operator corrects it
 * by hand, and the door that takes the corrected form depends on the release.
 *
 *  - Protocol 19's view door refuses every form in a view (422
 *    `INVALID_METADATA`), corrected or not. The form goes in at the `form`
 *    door, in a package that accepts saves, and the old row goes after it. A
 *    row whose form can be read holds that form's public address until then
 *    (409 `FORM_ADDRESS_TAKEN`), so the link is saved last.
 *  - 18.x has no `form` type. Its view door takes the corrected row in place.
 *
 * Every step was followed through the real doors of both releases. The text
 * starts in lower case, to stand after a colon.
 */
export function correctedFormSteps(row: CorrectedFormRow, serving: StoredFormServing): string {
    const container = row.holds === 'container';
    const object = row.object ?? 'OBJECT';
    const query = row.packageId !== undefined ? `?package=${row.packageId}` : '';
    const remove = `delete this row (DELETE /api/v1/meta/view/${row.name}${query})`;
    const target = container || row.renames === true ? `${object}.KEY` : row.name;
    const shipped = target === row.name ? row.shipped : undefined;
    const on19 = `${container ? `keep a copy of this container's body, then save each of its forms as its own form item named '${target}'` : `save the form as a form item named '${target}'`}`
        + `${formDoorOf(target, row.object, shipped)} the body is ${container ? 'that form\'s own' : 'this row\'s `config`'}, ${row.correction}, with its \`name\` '${target}', `
        + `${shipped !== undefined ? `its ${declarationOf(shipped)}, ` : ''}its \`object\` ${row.object !== undefined ? `'${row.object}'` : 'the object it edits'} and no \`data\`. Leave out a \`sharing\` that names a public link: this row can hold that address until it lets the form go. `
        + `Once ${container ? 'every form is saved' : 'that save is accepted'}, ${container ? containerRelease(row, row.lists === true) : remove}. `
        + `Then save ${container ? 'each form that had a public link' : 'the form'} again with its \`sharing\`${container ? '' : ', if it had a public link'}`;
    const again = (container ? ' Point anything that opened one of its forms under another name at the new name.' : '')
        + (row.renames === true ? ` Point anything that opened '${row.name}' at the new name.` : '');
    if (serving !== 'unknown') return `${on19}.${again}${runAgain(serving)}`;
    const inPackage = row.readOnly === true ? '?package=PACKAGE' : query;
    const accepts = row.readOnly === true ? `, where PACKAGE is a package that accepts saves ('${row.packageId}' does not)` : '';
    const on18 = row.renames === true
        ? `save the form with PUT /api/v1/meta/view/${target}${inPackage} with the same \`object\`, \`viewKind: 'form'\` and the corrected form under `
            + `\`config\`${accepts}, and once that save is accepted, ${remove}`
        : row.readOnly !== true
            ? `PUT /api/v1/meta/view/${row.name}${query} carrying the whole row, ${row.correctionInPlace}, replaces this row, so delete nothing`
            : container
                ? `save each of its forms and list views as its own item, ${row.correctionInPlace}, with PUT /api/v1/meta/view/${object}.KEY?package=PACKAGE, its \`viewKind\` and the `
                    + `body under \`config\`${accepts}, and once every save is accepted, ${remove}`
                : `PUT /api/v1/meta/view/${row.name}?package=PACKAGE carrying the whole row, ${row.correctionInPlace}${accepts}, and once that save is accepted, ${remove}`;
    return `if the server runs protocol 19, ${on19}. If it still runs 18.x, which has no form door, ${on18}.${again}${runAgain(serving)}`;
}

/** The list views a container body serves, whether or not its form content can be read. */
const servesLists = (body: Record<string, unknown>): boolean =>
    [body.list, ...Object.values((body.listViews ?? {}) as object)].some((l) => !!l && typeof l === 'object');

/**
 * [ADR-0159 D6 rule 7, D7-c] The way out for a stored `view` body the
 * projection cannot read ({@link projectViewForms}'s `unreadable`), whatever
 * its shape: the flattened overlay's own ({@link flattenedFormItemRemedy}),
 * else the corrected form's ({@link correctedFormSteps}).
 */
export function unreadableFormRemedy(
    row: { readonly name: string; readonly packageId?: string; readonly readOnly?: boolean; readonly shipped?: ShippedFormPair },
    body: unknown,
    serving: StoredFormServing = 'unknown',
): string {
    const flattened = flattenedFormItemRemedy(row, body, serving);
    if (flattened !== undefined) return flattened;
    const v = (body ?? {}) as Record<string, unknown>;
    const address = { name: row.name, ...(row.packageId !== undefined ? { packageId: row.packageId, readOnly: row.readOnly === true } : {}), shipped: row.shipped };
    const steps = v.viewKind === 'form' && !isAggregatedViewContainer(v)
        // The projection reads no object, or no name, out of the item.
        ? correctedFormSteps({
            ...address, holds: 'item', renames: !row.name.includes('.'),
            correction: 'lifted to the top level', correctionInPlace: 'its `name` and the `object` the form edits added',
        }, serving)
        : correctedFormSteps({
            ...address, holds: 'container', lists: servesLists(v),
            ...((object) => (object !== undefined ? { object } : {}))(deriveViewContainerObject(v)),
            correction: 'written again by hand where the stored entry is not an object (its `type` and `sections`)',
            correctionInPlace: 'its form content repaired (a `form` or `formViews` entry that is an object)',
        }, serving);
    return `Write the corrected form before you delete anything: ${steps}`;
}

/** The rows {@link readUnreadableFormBodies} has reported, so each is said once per process. */
const REPORTED_UNREADABLE = new Set<string>();

/**
 * [ADR-0159 D6 rule 7] Every stored `view` body the projection cannot turn
 * into `form` items, with the `sharing.publicLink` slugs it names: the doors
 * close each of those links. Each such row is said ONCE at `error`, naming the
 * row (type, name, package), the links it closed, the way out through the doors
 * of the server that prints it ({@link unreadableFormRemedy}), and the read-only
 * ceremony command that lists every stored row the protocol-19 switch cannot
 * move (`os migrate stored-forms`, ADR-0159 D7-c). The line does not say that
 * the row holds the upgrade: a server that prints it runs protocol 19 already.
 */
export async function readUnreadableFormBodies(
    host: Pick<FormReadHost, 'readActiveOverlayRows' | 'storedOverlayEntries' | 'rethrowUnlessMetadataStoreUnprovisioned'> & Pick<ProtocolHost, 'engine' | 'isSealedManagedItem' | 'isWritablePackage' | 'shippedArtifactsOf' | 'uninstalledNamedBaseRefusal'>,
    report: (line: string) => void = (line) => console.error(line),
): Promise<UnreadableFormBody[]> {
    const out: UnreadableFormBody[] = [];
    for (const entry of await storedEntries(inFormRequestScope(host as unknown as FormReadHost), 'view')) {
        const projection = projectViewForms(entry.data);
        if (projection.unreadable === undefined) continue;
        const body: UnreadableFormBody = {
            type: 'view',
            name: entry.name,
            ...(entry.packageId !== undefined ? { packageId: entry.packageId } : {}),
            reason: projection.unreadable.reason,
            links: projection.unreadable.links,
        };
        out.push(body);
        const key = `${body.type}\u0000${body.name}\u0000${body.packageId ?? ''}\u0000${body.reason}\u0000${body.links.join(',')}`;
        if (REPORTED_UNREADABLE.has(key)) continue;
        REPORTED_UNREADABLE.add(key);
        const where = body.packageId !== undefined ? `package '${body.packageId}'` : 'no package';
        const closed = body.links.length > 0 ? body.links.map((l) => `/forms/${l}`).join(', ') : 'no public link';
        const remedy = unreadableFormRemedy(
            { ...body, readOnly: acceptsNoSave(host, body), shipped: shippedFormPairOf(host, body.name) }, entry.data, 'this-server',
        );
        report(
            `[Protocol] The stored view '${body.name}' (${where}) carries form content that cannot be read: `
            + `${body.reason}. The public forms it names are closed: ${closed}. `
            + `To re-open them (ADR-0159 D6 rule 7): ${remedy.charAt(0).toLowerCase()}${remedy.slice(1)} `
            + '`os migrate stored-forms` lists it with every other stored row the protocol-19 form switch cannot move (ADR-0159 D7-c).',
        );
    }
    return out;
}

/**
 * [ADR-0159 D5, #38437] The form a `view` layer carries at `name`, projected
 * as the effective `form` read projects it ({@link projectViewForms}): marked
 * {@link PROJECTED_FORM_SOURCE_KEY}, its audience gate carried over, served
 * under the layer's own package. `null` when the layer carries no form at the
 * name: a list at the name, a body the projection cannot read, or no layer.
 * ⛔ Never parsed by `FormSchema`: the authored-only refusals do not apply.
 */
function projectedFormAt(viewLayer: unknown, name: string, packageId: string | undefined): Record<string, unknown> | null {
    if (!viewLayer || typeof viewLayer !== 'object') return null;
    const form = projectViewForms(viewLayer).forms.find((f) => f.name === name);
    return form === undefined ? null : projectedServed(form, packageOf(viewLayer) ?? packageId);
}

/** The three layers {@link withOldShapeFormLayers} reads and fills. */
interface FormLayers {
    code: unknown | null;
    overlay: unknown | null;
    effective: unknown | null;
}

/**
 * [ADR-0159 D5, #38437] The layered read of a `form` name, over BOTH types,
 * while the package that ships the name still authors it as an old shape:
 * every first-party form until card ④. The generic `form` layers know only
 * `form` items and stored `form` rows, so a base that ships the name in its
 * `views:` answered `code: null`, and so did every layer while only a
 * stored `view` row stood over it, although the by-name read and the list
 * serve the form (`readEffectiveFormItem`, {@link readEffectiveFormList}).
 *
 * - `code`: the generic `form` code (an authored `form` item) when there is
 *   one; else the same address's `view` code, projected. It is the shipping
 *   package's own document, the one Setup judges a withdrawal against.
 * - `effective`: the generic answer whenever a `form` layer answers (a stored
 *   `form` row, or an authored item); else, with no stored `form` row at the
 *   address, the same address's `view` effective, projected: the old shape a
 *   stored `view` row still replaces it with, or the base's own body.
 * - `overlay` is untouched: it is the stored `form` row, as stored. A `view`
 *   row is not a `form` overlay.
 *
 * A layer whose body states no `_packageId` is served under `packageId`, the
 * address the read answered for. Pure over the two answers; it reads nothing.
 */
export function withOldShapeFormLayers<T extends FormLayers>(name: string, form: T, view: FormLayers | undefined, packageId?: string): T {
    if (view === undefined) return form;
    const code = form.code ?? projectedFormAt(view.code, name, packageId);
    const effective = form.effective ?? (form.overlay === null || form.overlay === undefined
        ? projectedFormAt(view.effective, name, packageId)
        : null);
    return code === form.code && effective === form.effective ? form : { ...form, code, effective };
}

/**
 * [ADR-0159 D5, #38437] The per-package `form` layer over BOTH types: the
 * generic per-package `form` items, then, for each `(package, name)` none of
 * them holds, the form a per-package `view` item carries there, projected
 * ({@link projectViewForms}). An authored item shadows the projection of the
 * same package and name, as in the effective read. The anonymous doors read
 * this layer for withdrawals only (`formIntakeLayer`), where the projected
 * body withdraws exactly what its `view` item already withdraws there, so it
 * can only narrow.
 */
export function withProjectedPerPackageForms(forms: readonly unknown[], views: readonly unknown[]): unknown[] {
    const held = new Set<string>();
    for (const item of forms) {
        const name = (item as { name?: unknown } | null)?.name;
        if (typeof name === 'string') held.add(keyOf(packageOf(item), name));
    }
    const out = [...forms];
    for (const view of views) {
        const pkg = packageOf(view);
        for (const form of projectViewForms(view).forms) {
            const key = keyOf(pkg, form.name);
            if (held.has(key)) continue;
            held.add(key);
            out.push(projectedServed(form, pkg));
        }
    }
    return out;
}

/**
 * [#43916] Whether a form's declared expiry closes it at `now`, read as the
 * public form doors read it of the form they serve (`publicFormSharingClosed`,
 * `public-form-sharing.ts` in `@objectstack/rest`): an expiry that has passed,
 * or that cannot be read as a date, closes the form.
 */
function formExpired(sharing: unknown, now: number): boolean {
    const expiresAt = (sharing as { expiresAt?: unknown } | null | undefined)?.expiresAt;
    if (expiresAt === undefined || expiresAt === null) return false;
    const at = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
    return Number.isNaN(at) || at <= now;
}

/**
 * [#43916] The public address the doors would answer with `form` in place, or
 * `null`: every step the doors take of the form they serve, asked at the
 * request. Its `sharing` opens a slug, it names an object, its expiry has not
 * passed, and its object can take an anonymous submission on the posture in
 * force ({@link anonymousFormIntakeUnavailability}).
 */
async function publicAddressOf(
    host: FormReadHost & Pick<ProtocolHost, 'getServicesRegistry'>,
    form: Readonly<Record<string, unknown>>,
): Promise<string | null> {
    const { object, sharing } = form;
    const slug = anonymousFormIntakeSlug(sharing);
    if (slug === null || typeof object !== 'string' || object === '' || formExpired(sharing, Date.now())) return null;
    const unavailable = await anonymousFormIntakeUnavailability(object, tenancyPostureInForce.call(host),
        async () => (await host.readFlattenedMetaItems({ type: 'object' }, 'served')).items
            .find((item: { name?: unknown } | null) => item?.name === object));
    return unavailable === null ? slug : null;
}

/**
 * [#43916, ADR-0159 D6] The stored `form` rows the reads decline because an
 * installed package ships the form (`declinesStoredRow`, ADR-0131 D6), as the
 * public form doors' withdrawal layer holds them: a stored body of the name that
 * withdraws a form closes its public address, whichever body the reads serve.
 * Two readings, one per rule:
 *
 * - **Rules 4 and 6.** A row that explicitly withdraws (it keeps a link with a
 *   switch off) is held as stored, whatever package it is bound to: "a
 *   withdrawal of a name closes that name in every package".
 * - **Rule 11.** A row that stands over a shipping package's open form, first in
 *   the served-row order at that package's address ({@link servedFormHolding}),
 *   with a body the doors would not answer at the public address that form
 *   opens ({@link publicAddressOf}): no link, no switch on, a link to another
 *   address, an expiry that has passed or is no date, no object, an object the
 *   posture withholds. Asked at each shipping package's address. A row behind a
 *   declared override there, or bound to a package that does not ship the form,
 *   stands over nothing at it.
 *
 * A rule 11 row is held as the withdrawal it amounts to, and a withdrawal
 * closes the name in every package (rule 6's known limit, which fails closed).
 * So where two packages open one name at two addresses, a row that opens one of
 * them closes both, and so does one that stands behind a declared override in
 * one package and over the form of the other.
 *
 * Items for the withdrawal layer alone: they only ever close a form, and no
 * read that serves a document lists them. Inside a form request the stored
 * rows are the request's own reading ({@link formRequestScope}).
 */
export async function declinedFormWithdrawals(
    host: FormReadHost & Pick<ProtocolHost, 'declinesStoredRow' | 'getServicesRegistry' | 'shippedArtifactsOf'>,
): Promise<Record<string, unknown>[]> {
    const declines = (entry: StoredOverlayEntry, name: unknown): boolean => host.declinesStoredRow('form', name, storedEntryRow(entry));
    if (!(await storedEntries(host, 'form')).some((entry) => declines(entry, storedFormNameOf(entry)))) return [];
    const installed = installedManifestsOfEngine(host.engine);
    const places = await storedFormPlaces(host);
    const out: Record<string, unknown>[] = [];
    for (const place of places) {
        const [name] = place.holds.keys();
        if (place.type !== 'form' || name === undefined || !declines(place.entry, name)) continue;
        const body: Record<string, unknown> = { ...place.entry.data, name };
        if (formExplicitlyWithdraws(body) !== undefined) {
            out.push(body);
            continue;
        }
        const over = (host.shippedArtifactsOf('form', name) as { sharing?: unknown }[]).filter((form) => {
            const packageId = packageOf(form);
            return packageId !== undefined && anonymousFormIntakeSlug(form.sharing) !== null
                && servedFormHolding(places, name, packageId, installed)?.place === place;
        });
        if (over.length === 0) continue;
        const address = await publicAddressOf(host, body);
        const closed = over.find((form) => anonymousFormIntakeSlug(form.sharing) !== address);
        if (closed !== undefined) out.push({ ...body, sharing: { ...(closed.sharing as object), enabled: false } });
    }
    return out;
}
