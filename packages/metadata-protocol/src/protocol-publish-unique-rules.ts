// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The unique rules a publish would make live over rows that already break them.
 *
 * A draft is judged when it is saved, against the rows of that moment. Rows
 * that repeat the key can arrive before it is published, so the promotion asks
 * the save door's question again ({@link uniqueOverDuplicatesFindings}) and
 * answers its refusal: `409 DESTRUCTIVE_CHANGE`, finding
 * `unique_over_duplicates`. No publish door takes a `force`.
 *
 * The draft is compared with the object as it is live now, so a draft that
 * changes no unique rule reads no row and is published as before.
 *
 * ⛔ Never asked inside the transaction of a package publish. The reading goes
 * to the driver on a connection of its own, and a pool of one connection
 * (SQLite) would wait for the transaction that waits for it. So the batch asks
 * for all its drafts before the transaction opens
 * ({@link newUniqueFindingsOfDrafts}) and hands each promotion its answer,
 * which the promotion gives at the same place as the per-item publish: last,
 * when nothing else refuses the draft.
 */

import type { ProtocolHost } from './protocol-host.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';
import { OBJECT_EXTENSION_TYPE } from './protocol-object-extension-item.js';
import { extendedObjectChange, uniqueOverDuplicatesFindings } from './protocol-write-face.js';

/** What {@link uniqueOverDuplicatesFindings} answers. */
export type UniqueFindings = Awaited<ReturnType<typeof uniqueOverDuplicatesFindings>>;

/** The promotion request's field for them (`ObjectStackProtocolImplementation#promoteDraftForPublish`), kept here so the facade stays at its line ceiling. */
export interface PromotionUniqueFindings {
    /** What the draft's new unique rules break, when a package publish asked already. */
    uniqueFindings?: UniqueFindings;
}

type Host = Pick<ProtocolHost, 'engine' | 'foldObjectExtendersFromRegistry' | 'isSealedManagedItem' | 'readMetaItem'>;

/** A draft as a promotion would make it live: its canonical type, its body and the package it goes into. */
export interface PromotedBody {
    readonly type: string;
    readonly name: string;
    readonly body: unknown;
    readonly packageId: string | null;
}

/**
 * The findings of publishing `draft`. Empty for a type other than an object
 * and an object extension, for an object nothing serves yet (it has no rows of
 * its own), and for one a code package ships: the store refuses that row
 * itself. A live object that cannot be read leaves the publish unchecked, as
 * it leaves the save.
 */
export async function newUniqueFindingsOfDraft(host: Host, draft: PromotedBody): Promise<UniqueFindings> {
    const { type, name, body, packageId } = draft;
    if (type === OBJECT_EXTENSION_TYPE) {
        const change = extendedObjectChange(host.engine?.registry, name, body, packageId);
        return change ? uniqueOverDuplicatesFindings(host.engine, name, change.prev, change.next) : [];
    }
    if (type !== 'object' || host.isSealedManagedItem(type, name)) return [];
    let live: unknown;
    try {
        live = await host.readMetaItem({ type, name, ...(packageId ? { packageId } : {}) });
    } catch (error) {
        console.warn(
            `[Protocol] object '${name}': its live definition could not be read `
            + `(${(error as { message?: string } | null)?.message ?? String(error)}); the publish is not checked for a new unique rule.`,
        );
        return [];
    }
    const prev = (live as { item?: unknown } | undefined)?.item;
    return prev ? uniqueOverDuplicatesFindings(host.engine, name, prev, host.foldObjectExtendersFromRegistry(type, name, body)) : [];
}

/** The object and object extension drafts of a package publish, each with its findings, read before the transaction. Each is read under the package it was listed in. */
export async function newUniqueFindingsOfDrafts<D extends { type: string; name: string; packageId: string | null }>(
    host: Host & Pick<ProtocolHost, 'getOverlayRepo'>,
    drafts: readonly D[],
    fail: (error: unknown, draft: D) => Error,
): Promise<Map<D, UniqueFindings>> {
    const found = new Map<D, UniqueFindings>();
    const repo = host.getOverlayRepo();
    // A repository shape without a by-name read has no body to judge here.
    if (typeof repo.get !== 'function') return found;
    for (const draft of drafts) {
        const type = canonicalMetaType(draft.type);
        if (type !== 'object' && type !== OBJECT_EXTENSION_TYPE) continue;
        try {
            const stored = await repo.get(
                { type, name: draft.name, org: 'env' } as Parameters<typeof repo.get>[0],
                { state: 'draft', packageId: draft.packageId },
            );
            if (!stored) continue;
            found.set(draft, await newUniqueFindingsOfDraft(host, { type, name: draft.name, body: stored.body, packageId: draft.packageId }));
        } catch (error) {
            throw fail(error, draft);
        }
    }
    return found;
}
