// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44844] The stored `sys_metadata` rows of ONE item, read once, and the picks
 * made among them.
 *
 * An item has more than one stored row: a published one and a draft, each once
 * per package that holds it, once package-less, and once per member of a
 * bundled type. A save and a publish ask for several of them, and each question
 * used to be a store read of its own: the `_lock` gate's rows, the lock family,
 * the create-only check, the parent, then the same again inside the write's
 * transaction. On a hosted database each is a round trip.
 *
 * Two reads answer them all, and they are never mixed:
 *
 *  - {@link holdItemRows}, BEFORE the write's transaction: read when the first
 *    question is asked, held for the length of one request, never cached. It
 *    answers what a door judges and which parent it hands the write.
 *  - `SysMetadataRepository.put`'s own read, INSIDE the transaction and never
 *    given these rows: the row the write's lock judges, the create-only check
 *    asked again and the published row under a draft are picked from it. A row
 *    that moved since the held read is refused there.
 *
 * {@link pickItemRow} selects by the `where` the store would have been sent.
 */

import type { ItemAddress } from './item-lock.js';
import { rowMatchesOverlayWhere } from './protocol-overlay-merge.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import type { ObjectStackProtocolImplementation } from './protocol.js';
import type { SysMetadataRepository } from './sys-metadata-repository.js';

/** One stored row of an item, as the engine answers it. */
export type StoredItemRow = Record<string, any>;

/** The first of `rows` the store would answer for `where`, an equality `where`; `null` when none is. */
export function pickItemRow(rows: readonly StoredItemRow[], where: Readonly<Record<string, unknown>>): StoredItemRow | null {
    return rows.find((row) => rowMatchesOverlayWhere(row, where)) ?? null;
}

/** Every one of `rows` the store would answer for `where` ({@link pickItemRow}). */
export function pickItemRows(rows: readonly StoredItemRow[], where: Readonly<Record<string, unknown>>): StoredItemRow[] {
    return rows.filter((row) => rowMatchesOverlayWhere(row, where));
}

/** What a door asks of one item's held rows. */
export interface HeldItemRows {
    /**
     * The request's host, its `_lock` gate and lock-family judge answered from
     * the held rows. Everything else is the host it was made from, an override
     * on the instance included.
     */
    readonly host: ProtocolHost;
    /**
     * The repository, its `headAt` and `get` of the item answered from the held
     * rows. ⛔ For what is judged before the write; the write itself goes
     * through the repository the host answers.
     */
    readonly repo: SysMetadataRepository;
    /** [#44622] The held rows themselves: every state, every package. */
    readonly rows: () => Promise<readonly StoredItemRow[]>;
}

/**
 * Hold the stored rows of the item `type`/`name` for one request: one read,
 * made when the first question is asked. A read that fails answers that
 * question's caller, which owns its verdict, and is not kept: the next question
 * asks the store again.
 *
 * `type` is the canonical spelling, the one the item's rows are written under.
 * A question about another address goes to the store, and so does the read of
 * the type's other spelling (the tolerance for rows older than that rule).
 */
export function holdItemRows(
    host: Pick<ProtocolHost, 'facade' | 'findEnvironmentRows' | 'getOverlayRepo' | 'overlayLockLayerAt'>,
    type: string,
    name: string,
): HeldItemRows {
    const store = host.getOverlayRepo();
    const holds = (at: { type: string; name: string }) => at.type === type && at.name === name;
    let held: Promise<StoredItemRow[]> | undefined;
    const rows = async (): Promise<StoredItemRow[]> => {
        // [#21911] The explicit system opt-in, as every read of the rows makes.
        const read = held ??= Promise.resolve(
            host.findEnvironmentRows('sys_metadata', { where: { type, name }, context: { isSystem: true } }),
        ).then((found) => found ?? []);
        try {
            return await read;
        } catch (error) {
            if (held === read) held = undefined;
            throw error;
        }
    };

    const headAt: SysMetadataRepository['headAt'] = async (ref, opts) =>
        store.headAt(ref, holds(ref) ? { ...opts, rows: await rows() } : opts);
    const get: SysMetadataRepository['get'] = async (ref, opts) =>
        store.get(ref, holds(ref) ? { ...opts, rows: await rows() } : opts);
    const repo = new Proxy(store, {
        get(target, key) {
            if (key === 'headAt') return headAt;
            if (key === 'get') return get;
            const member = Reflect.get(target, key, target) as unknown;
            return typeof member === 'function' ? member.bind(target) : member;
        },
    });

    // The same protocol, its state and overrides included: the gates are its
    // own methods, reaching the rows through the two members replaced here.
    const facade = Object.create(host.facade, {
        getOverlayRepo: { value: () => repo },
        overlayLockLayerAt: {
            value: async (address: ItemAddress, options: { readonly otherSpelling: boolean }, activeRows?: readonly StoredItemRow[]) =>
                host.overlayLockLayerAt(
                    address,
                    options,
                    (activeRows ?? (holds(address) && !options.otherSpelling ? await rows() : undefined)) as Parameters<ProtocolHost['overlayLockLayerAt']>[2],
                ),
        },
    }) as ObjectStackProtocolImplementation;
    return { host: protocolHost(facade), repo, rows };
}
