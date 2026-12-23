// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44074] Saves that can be taken back: a door that publishes several items
 * one by one saves them through here, and when one of them fails it puts back
 * what the earlier ones changed.
 *
 * One database transaction around the saves is no substitute: a published
 * object syncs its table, and the sync and the reads of a save wait for the
 * transaction that holds them.
 *
 * ## What is put back
 *
 * Each item goes back to the row this package held right before its save:
 * that body again, or no row when the save created it. The row is written by
 * the repository alone, with no rule of the save door asked: the body stood
 * there a moment ago, and a rule that landed since it was first saved must not
 * keep it out. What a publish does after its row (the registry, the storage,
 * the projector, the mutation event, the fill of stored computed fields) is
 * done again for the row put back, so what is served is what is stored.
 * A published `form` also removes the old-shape `view` row of its address
 * (ADR-0159 D5): that row is put back first, so the address is never left
 * without a form.
 *
 * ## What is not, and is told instead
 *
 *  - ⛔ An item somebody changed since: the row is compared with the one the
 *    save left, inside the write's own lock, and an edit is never overwritten.
 *  - A position or permission set the save created and people hold by now:
 *    removing it would take what they hold away.
 *  - A credential the saved body carried: the channel keeps one per item, and
 *    the one it replaced is gone.
 *  - A step that failed. The others are still put back.
 *
 * A column an added field created stays in the table, and a flow that ran
 * while the item was live has run. The history keeps both writes: it is
 * append-only.
 */

import { ConflictError, hashSpec, itemDiscriminator } from '@objectstack/metadata-core';
import { mutationEventMember, memberOption } from './protocol-bundle-members.js';
import { oldShapeFormRowNames } from './protocol-form-writes.js';
import { heldNameDeleteRefusal } from './protocol-held-name.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import { mutationEventPackage, projectorEventPackage } from './protocol-mutation-package.js';
import { captureStoredExpressionChange, fillStoredExpressionChange } from './protocol-stored-expression-fill.js';
import { canonicalMetaType, type ObjectStackProtocolImplementation } from './protocol.js';

type SaveRequest = Parameters<ObjectStackProtocolImplementation['saveMetaItem']>[0];
type SaveReceipt = Awaited<ReturnType<ObjectStackProtocolImplementation['saveMetaItem']>>;
type OverlayRef = Parameters<ReturnType<ProtocolHost['getOverlayRepo']>['put']>[0];

/** Why an item was not put back as it was. */
export type NotUndoneReason =
    /** Somebody changed or removed it after the save; it is as they left it. */
    | 'changed_since'
    /** The save created it and people hold it by now; it is still there. */
    | 'in_use'
    /** Its row is back, and the credential the saved body carried is not the one it had. */
    | 'credential_replaced'
    /** Its row is back, and this process may still serve the saved one until it restarts. */
    | 'still_served'
    /** It could not be put back; the saved content is still live. */
    | 'failed';

export interface NotUndoneItem {
    readonly type: string;
    readonly name: string;
    /** The bundle member (an email template's locale), for a type that has them. */
    readonly member?: string;
    readonly reason: NotUndoneReason;
    /** A version of it stood here before the save, and is in its history. */
    readonly existedBefore: boolean;
    /** What the step threw, for the server log. */
    readonly error?: unknown;
}

export interface UndoneItem {
    readonly type: string;
    readonly name: string;
    readonly member?: string;
}

export interface MetaItemSavesUndo {
    /** Back at the version it held before the save. */
    readonly restored: readonly UndoneItem[];
    /** Created by the save, and gone again. */
    readonly removed: readonly UndoneItem[];
    readonly notUndone: readonly NotUndoneItem[];
}

export interface UndoableMetaItemSaves {
    /** `saveMetaItem`, with the row it replaces remembered. */
    save(request: SaveRequest): Promise<SaveReceipt>;
    /** The saved items whose rows are no longer the ones these saves left. Reads only. */
    changedSince(): Promise<UndoneItem[]>;
    /** Put every saved item back, newest first. Never throws: what it could not put back is in the answer. */
    undo(trail: { actor?: string; message: string }): Promise<MetaItemSavesUndo>;
}

interface StoredRow { readonly hash: string; readonly body: unknown }

/** One row a save changed: what stood there, and what the save left (`null` for no row). */
interface ChangedRow {
    readonly type: string;
    readonly name: string;
    readonly member: string | undefined;
    readonly before: StoredRow | null;
    after: string | null;
}

interface SavedItem {
    readonly row: ChangedRow;
    /** The old-shape `view` rows a `form` save removed or saved again. */
    readonly formRows: readonly ChangedRow[];
    readonly carriedCredential: boolean;
    /** The row was already another's right after the save. */
    readonly overwritten: boolean;
}

class ChangedSince extends Error {}

/** `error` is one the save door answers a client with: nothing was written, or the write was another's. */
function isClientAnswer(error: unknown): boolean {
    const declared = error as { status?: unknown; statusCode?: unknown } | null | undefined;
    const status = typeof declared?.status === 'number' ? declared.status : declared?.statusCode;
    return typeof status === 'number' && status >= 400 && status < 500;
}

const refOf = (row: Pick<ChangedRow, 'type' | 'name'>) => ({ type: row.type, name: row.name, org: 'env' }) as OverlayRef;
const shown = ({ type, name, member }: ChangedRow): UndoneItem => ({ type, name, ...memberOption(member) });

/** Saves into `packageId`, each remembered so that all of them can be put back. */
export function undoableMetaItemSaves(protocol: ObjectStackProtocolImplementation, packageId: string): UndoableMetaItemSaves {
    const host = protocolHost(protocol);
    const saved: SavedItem[] = [];

    const stored = async (row: Pick<ChangedRow, 'type' | 'name' | 'member'>): Promise<StoredRow | null> => {
        const repo = host.getOverlayRepo();
        const { head } = await repo.headAt(refOf(row), { state: 'active', packageId, ...memberOption(row.member) });
        return head ? { hash: head.hash, body: head.body } : null;
    };
    const capture = async (type: string, name: string, member?: string): Promise<ChangedRow> =>
        ({ type, name, member, before: await stored({ type, name, member }), after: null });

    const save = async (request: SaveRequest): Promise<SaveReceipt> => {
        const type = canonicalMetaType(request.type);
        const row = await capture(type, request.name, itemDiscriminator(type, request.item));
        const formRows: ChangedRow[] = [];
        if (type === 'form') {
            for (const name of await oldShapeFormRowNames(host, { name: request.name, packageId })) formRows.push(await capture('view', name));
        }
        const channel = host.credentialChannelFor(type);
        // Asked before the save, which moves the credential out of the body.
        const carriedCredential = channel !== undefined && row.before !== null
            && hashSpec(channel.strip(structuredClone(request.item)), type) !== hashSpec(request.item, type);
        const remember = async (version?: string) => {
            const now = await stored(row);
            row.after = now?.hash ?? null;
            for (const formRow of formRows) formRow.after = (await stored(formRow))?.hash ?? null;
            const overwritten = version !== undefined && (now === null || (await host.receiptVersion(now.hash)) !== version);
            saved.push({ row, formRows, carriedCredential, overwritten });
        };
        try {
            const receipt = await protocol.saveMetaItem(request);
            await remember(receipt.version);
            return receipt;
        } catch (error) {
            // A save that failed after its row was written left the row there.
            if (!isClientAnswer(error)) {
                const now = await stored(row).catch(() => undefined);
                if (now !== undefined && (now?.hash ?? null) !== (row.before?.hash ?? null)) await remember();
            }
            throw error;
        }
    };

    const isChanged = async ({ row, overwritten }: SavedItem): Promise<boolean> =>
        overwritten || ((await stored(row))?.hash ?? null) !== row.after;

    return {
        save,
        changedSince: async () => {
            const changed: UndoneItem[] = [];
            for (const item of saved) if (await isChanged(item)) changed.push(shown(item.row));
            return changed;
        },
        undo: async (trail) => {
            const restored: UndoneItem[] = [];
            const removed: UndoneItem[] = [];
            const notUndone: NotUndoneItem[] = [];
            for (const item of [...saved].reverse()) {
                const told = shown(item.row);
                const existedBefore = item.row.before !== null;
                const leave = (reason: NotUndoneReason, error?: unknown) =>
                    notUndone.push({ ...told, reason, existedBefore, ...(error !== undefined ? { error } : {}) });
                try {
                    if (await isChanged(item)) { leave('changed_since'); continue; }
                    const held = existedBefore ? undefined : await heldNameDeleteRefusal(host, {
                        singularType: item.row.type, name: item.row.name, packageId, stillShipped: false,
                        ...(trail.actor !== undefined ? { actor: trail.actor } : {}),
                    });
                    if (held) { leave('in_use', held); continue; }
                    let unserved: unknown;
                    for (const row of [...item.formRows, item.row]) unserved = (await putBack(host, packageId, row, trail)) ?? unserved;
                    if (unserved !== undefined) leave('still_served', unserved);
                    else if (item.carriedCredential) leave('credential_replaced');
                    else (existedBefore ? restored : removed).push(told);
                } catch (error) {
                    if (error instanceof ChangedSince) leave('changed_since');
                    else leave('failed', error);
                }
            }
            return { restored, removed, notUndone };
        },
    };
}

/**
 * One row, back as it was: written or removed under the lock of the version
 * the save left there, then taken live. Throws {@link ChangedSince} when that
 * lock finds another version, and what the store threw when nothing was
 * written. Answers what kept the row put back from being served, if anything.
 */
async function putBack(
    host: ProtocolHost,
    packageId: string,
    row: ChangedRow,
    trail: { actor?: string; message: string },
): Promise<unknown> {
    const { type, name, member, before, after } = row;
    if ((before?.hash ?? null) === after) return undefined;
    const repo = host.getOverlayRepo();
    const source = 'protocol.undoMetaItemSaves';
    const options = {
        actor: trail.actor ?? null,
        source,
        message: trail.message,
        intent: host.restoreWriteFor(type, name, packageId, host.isArtifactBacked(type, name), source, trail.actor).intent,
        state: 'active' as const,
        packageId,
    };
    /** Takes the row live; answers what kept it from being served, if anything. */
    let takeLive: () => Promise<{ unserved: unknown; storageRefused: boolean }>;
    try {
        if (before !== null) {
            await repo.put(refOf(row), before.body, { ...options, parentVersion: after, opType: 'revert' });
            takeLive = async () => {
                const refused = await host.applyRegistryWriteThrough({
                    type, name, item: before.body, packageId, organizationId: null, answerFaults: true,
                });
                const storage = await host.ensureObjectStorage(type, name);
                return { unserved: refused?.error ?? (storage && new Error(storage.message)), storageRefused: storage !== undefined };
            };
        } else {
            // A row that is none before and none after returned above.
            await repo.delete(refOf(row), { ...options, parentVersion: after!, ...memberOption(member) });
            takeLive = async () =>
                ({ unserved: (await host.restoreArtifactRegistryView(type, name, null, packageId, member))?.error, storageRefused: false });
        }
    } catch (error) {
        if (error instanceof ConflictError) throw new ChangedSince();
        throw error;
    }

    // From here on the row is back: a step that fails is told apart.
    try {
        const expressions = captureStoredExpressionChange(host.engine, type, name);
        const live = await takeLive();
        let { unserved } = live;
        const projection = await host.runMutationProjector({
            type, name, state: before !== null ? 'active' : 'deleted', organizationId: null,
            ...(before !== null ? { body: before.body } : {}),
            ...projectorEventPackage(type, packageId),
        });
        if (projection && !projection.success) unserved ??= new Error(`the records derived from ${type} '${name}' did not follow it`);
        host.emitMetadataMutation({
            type, name, state: before !== null ? 'active' : 'deleted', organizationId: null,
            ...mutationEventMember(type, member),
            ...mutationEventPackage(packageId),
        });
        await fillStoredExpressionChange(expressions, { storageRefused: live.storageRefused });
        return unserved;
    } catch (error) {
        return error;
    }
}
