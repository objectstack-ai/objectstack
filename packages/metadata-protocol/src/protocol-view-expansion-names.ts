// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 22] Two view-container expansion members of
 * `ObjectStackProtocolImplementation`, moved out of `protocol.ts` whole: the
 * by-name read's answer for a view name no stored row holds but a stored
 * container expands (`resolveRowlessExpandedView`, #21442/#21967: the list
 * read's own rows, parse, expansion and selection), and the expansion of a
 * container on another package's object under the container's own name
 * (`expandUnderOwnName`, #21334).
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same reads in the same
 * order, the same `#5532` discrimination, the same selection, and the same
 * names given to the expanded items. One reading was added since, in
 * `expandUnderOwnName`: `formMembersAPackageShips` (ADR-0159 D7). One function
 * was added beside them, not moved from the class:
 * `storedContainerFormsUnderShippedNames` (ADR-0159 D6 rule 10, D7), which
 * `getViewItemsWithStoredForms` reads.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps both methods — the published `dist/*.d.ts` lists their
 * names, docblocks and declared signatures — and each body is one literal of
 * exactly the {@link ViewExpansionNamesHost} members it reads, each handed
 * over as a closure, plus a `.call`. Every other reader of either method
 * keeps calling the class method.
 *
 * What the bodies read of `protocol.ts`'s own module-level declarations they
 * import from it; what they import from elsewhere, they import from where
 * `protocol.ts` imported it. Nothing re-exports this module, so the published
 * surface does not move.
 */

import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { expandViewContainer, isAggregatedViewContainer } from '@objectstack/spec/ui';
import type { ObjectStackProtocolImplementation, RowlessExpandedView } from './protocol.js';
import { servedViewExpansion } from './protocol.js';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; a function's `this` is the `Pick` of the
 * members it reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface ViewExpansionNamesHost {
    readonly expandStoredViewContainers: ObjectStackProtocolImplementation['expandStoredViewContainers'];
    readonly isShippedByAnotherPackage: ObjectStackProtocolImplementation['isShippedByAnotherPackage'];
    readonly namesWithOwnStoredRow: ObjectStackProtocolImplementation['namesWithOwnStoredRow'];
    readonly readActiveOverlayRows: ObjectStackProtocolImplementation['readActiveOverlayRows'];
    readonly rethrowUnlessMetadataStoreUnprovisioned: ObjectStackProtocolImplementation['rethrowUnlessMetadataStoreUnprovisioned'];
    readonly runtimeViewContainerObject: ObjectStackProtocolImplementation['runtimeViewContainerObject'];
    readonly shippedArtifactsOf: ObjectStackProtocolImplementation['shippedArtifactsOf'];
    readonly storedOverlayEntries: ObjectStackProtocolImplementation['storedOverlayEntries'];
}

/** The body of `ObjectStackProtocolImplementation#resolveRowlessExpandedView`; the method's docblock there is its contract. */
export async function resolveRowlessExpandedView(
    this: Pick<ViewExpansionNamesHost, 'expandStoredViewContainers' | 'namesWithOwnStoredRow' | 'readActiveOverlayRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'storedOverlayEntries'>,
    request: { type: string; name: string; packageId?: string },
): Promise<RowlessExpandedView | undefined> {
    if ((PLURAL_TO_SINGULAR[request.type] ?? request.type) !== 'view') return undefined;
    let records: any[] = [];
    // [#21967] Naming a package, the package-less rows in scope stand in,
    // read as the list scoped to that package reads them (the
    // package-agnostic read, filtered back to the package-less rows).
    let standInRows: any[] = [];
    try {
        records = await this.readActiveOverlayRows(
            { type: request.type, ...(request.packageId ? { packageId: request.packageId } : {}) },
        );
        if (request.packageId) {
            standInRows = (await this.readActiveOverlayRows({ type: request.type }))
                .filter((row) => (row?.package_id ?? null) === null);
        }
    } catch (error) {
        // [#5532] The list read's rule: only an unprovisioned store means
        // "no rows". Any other failure is not answered as "nothing expands
        // this name".
        this.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    const rows = [...records, ...standInRows];
    if (this.namesWithOwnStoredRow(rows, request.packageId).has(request.name)) return undefined;
    return servedViewExpansion(
        this.expandStoredViewContainers(request.type, this.storedOverlayEntries(request, rows)),
        request.name,
        request.packageId,
    );
}

/** The body of `ObjectStackProtocolImplementation#expandUnderOwnName`; the method's docblock there is its contract. */
export function expandUnderOwnName(
    this: Pick<ViewExpansionNamesHost, 'isShippedByAnotherPackage' | 'shippedArtifactsOf'>,
    type: string,
    object: string,
    container: Record<string, any>,
    ownPackageId: string | undefined,
): Record<string, unknown>[] {
    const ownName = typeof container.name === 'string' && container.name !== '' ? container.name : undefined;
    if (ownName === undefined) return [];
    const under = `${object}.${ownName}`;
    const expandAt = under;
    const list = container.list;
    const bare = !!list && typeof list === 'object' && !(typeof list.name === 'string' && list.name !== '');
    const source = bare ? { ...container, list: { ...list, name: ownName } } : container;
    const bareSpelled = `${expandAt}.${ownName}`;
    const underIsShipped = this.isShippedByAnotherPackage(type, under, ownPackageId);
    const shippedForms = ownPackageId === undefined ? formMembersAPackageShips.call(this, object, container) : [];
    let formMember = 0;
    return expandViewContainer(expandAt, source).map((vi) => {
        // [ADR-0159 D7] Read under its package's form name (`formMembersAPackageShips`).
        const shipped = vi.viewKind === 'form' ? shippedForms[formMember++] : undefined;
        if (shipped !== undefined) return { ...shipped };
        const item: Record<string, any> = { ...vi, object };
        const name = String(item.name);
        const fromBare = bare
            && item.viewKind === 'list'
            && item.config?.name === ownName
            && name.startsWith(bareSpelled)
            && /^(_\d+)?$/.test(name.slice(bareSpelled.length));
        if (fromBare) {
            const authored = { ...item.config };
            delete authored.name;
            item.config = authored;
            if (!underIsShipped) {
                item.name = under;
                delete item._diagnostics;
            }
        }
        return item;
    });
}

/**
 * [ADR-0159 D7] One slot per form member of `container`, in the spec's
 * expansion order: the member as the loaders name it, where a package ships a
 * `form` item of that name bound to `object`; `undefined` where none does.
 *
 * From protocol 19 a stored row is read under the name its package's form is
 * served under. The item carries no package, as its row carries none, so a
 * row whose package cannot be told apart is read at every package that ships
 * the name, and reads closed at each. Every list, and every form member no
 * package ships, keeps the name it had; so does every member of a container
 * filed under another key than the loaders file one under (#21334).
 */
function formMembersAPackageShips(
    this: Pick<ViewExpansionNamesHost, 'shippedArtifactsOf'>,
    object: string,
    container: Record<string, any>,
): Array<Record<string, unknown> | undefined> {
    if (container.name !== object) return [];
    const members = expandViewContainer(object, container).filter((member) => member.viewKind === 'form');
    if (members.length === 0) return [];
    return members.map((member) => {
        const ships = this.shippedArtifactsOf('form', String(member.name))
            .some((form) => (form as { object?: unknown } | null)?.object === object);
        return ships ? (member as unknown as Record<string, unknown>) : undefined;
    });
}

/**
 * [ADR-0159 D6 rule 10, D7] The form members of every active stored view
 * container bound to a package, read under the names the loaders give them
 * (`OBJECT.KEY`) wherever a package ships a `form` item of that name bound to
 * the container's object ({@link formMembersAPackageShips}, the predicate the
 * package-less row is read under), each carrying its row's package.
 *
 * Read for one reader alone: the anonymous form doors' withdrawal judgement
 * (`getViewItemsWithStoredForms`), which the kept reader judges every stored
 * old-shape body against under the name it is served as. These items only
 * widen what that judgement reads, so they can only close a form, never open
 * one, and they are never served: the `view` list, the `form` read and every
 * stored-row reader keep the expansion they had
 * ({@link ObjectStackProtocolImplementation.expandStoredViewContainers}).
 *
 * The cost is the doors' known limit, which fails closed: a withdrawal of a
 * name closes that name's form in every package, and a stored container's
 * entry is now also judged under the loaders' name of its key.
 *
 * Only a container stored under its object's name is read here; a container
 * stored under another name keeps the names its own expansion gives it.
 *
 * `request.packageId`, when given, reads only the rows bound to that package
 * (the list read beside it also reads stand-in rows); the doors pass none. An
 * unprovisioned store reads none (the #5532 rule).
 */
export async function storedContainerFormsUnderShippedNames(
    host: Pick<ViewExpansionNamesHost, 'readActiveOverlayRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'runtimeViewContainerObject' | 'shippedArtifactsOf' | 'storedOverlayEntries'>,
    request: { packageId?: string },
): Promise<Record<string, unknown>[]> {
    const read = { type: 'view', ...(request.packageId ? { packageId: request.packageId } : {}) };
    let rows: any[] = [];
    try {
        rows = await host.readActiveOverlayRows(read);
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return [];
    }
    const out: Record<string, unknown>[] = [];
    for (const entry of rows.length === 0 ? [] : host.storedOverlayEntries(read, rows)) {
        // A package-less row is read under these names by its own expansion
        // (`expandUnderOwnName`); only a row bound to a package is added here.
        if (entry.packageId === undefined || !isAggregatedViewContainer(entry.data)) continue;
        const container = entry.data as Record<string, any>;
        const object = host.runtimeViewContainerObject(container);
        if (!object) continue;
        for (const member of formMembersAPackageShips.call(host, object, container)) {
            if (member === undefined) continue;
            // Read for its withdrawal alone: it declares no default.
            const { isDefault: _default, ...item } = member;
            out.push({ ...item, _packageId: entry.packageId });
        }
    }
    return out;
}
