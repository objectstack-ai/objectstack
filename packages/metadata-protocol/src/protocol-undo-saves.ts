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
 * A position that declares earlier names (`renamedFrom`) takes the holders of
 * those names over: the undo also moves the holders back, each one nobody
 * changed since. Also when the position itself stays because something else
 * names it by now. A new position that stays always loses its claim on the
 * names its save moved holders from, and first: with it, a later boot or reload
 * would move people to it again, whoever moved them back and whenever the name
 * is free. That holds for an old name in use again too.
 *
 * ## What is not, and is told instead
 *
 * An ITEM that is not as it was ({@link NotUndoneItem}):
 *  - ⛔ One somebody changed since: the row is compared with the one the
 *    save left, inside the write's own lock, and an edit is never overwritten.
 *  - A position or permission set the save created and people hold by now:
 *    removing it would take what they hold away. The holders its own rename
 *    moved to it do not count when all of them move back. The undo leaves the
 *    holders where they are when the old name is in use again, so then they do.
 *  - A step that failed. The others are still put back.
 *  - One whose write failed and whose row could not be read since: nobody can
 *    say what stands there.
 *
 * What a save changed BESIDE the item's row and nothing here takes back
 * ({@link LeftBehind}), told whether the item went back or not:
 *  - a stored credential of the item (`protocol-undo-credentials.ts`);
 *  - the holders of a renamed position that did not move back;
 *  - the table of a new object, and the columns and indexes of a changed one.
 *
 * What ran while an item was live has run: a flow, a hook. The history keeps
 * both writes: it is append-only. Everything else a save starts follows the
 * mutation event or the projector of the row put back: triggers and
 * schedules, hooks, actions, translations, knowledge indexes, datasource
 * pools, the security catalog and its suggestions.
 *
 * ## Who else wrote
 *
 * A caller that created the package may rather delete it whole. It asks
 * {@link UndoableMetaItemSaves.keptItems} (what an undo would leave) and
 * {@link UndoableMetaItemSaves.addedByOthers} (rows of the package these saves
 * did not write) first, and {@link UndoableMetaItemSaves.afterPackageDeleted}
 * once it is gone.
 */

import { catalogNameHolderReaderOf, isFederatedObject, positionHolderMoveRecorderOf, type MovedPositionHolders } from '@objectstack/core';
import { ConflictError, itemDiscriminator } from '@objectstack/metadata-core';
import { mutationEventMember, memberOption } from './protocol-bundle-members.js';
import { oldShapeFormRowNames } from './protocol-form-writes.js';
import { heldNameDeleteRefusal } from './protocol-held-name.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import { mutationEventPackage, projectorEventPackage } from './protocol-mutation-package.js';
import { OBJECT_EXTENSION_TYPE } from './protocol-object-extension-item.js';
import { captureStoredExpressionChange, fillStoredExpressionChange } from './protocol-stored-expression-fill.js';
import { credentialsBefore, credentialsLeft, type CredentialLeft, type CredentialsBefore } from './protocol-undo-credentials.js';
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
    /** Its row is back, and this process may still serve the saved one until it restarts. */
    | 'still_served'
    /** It could not be put back; the saved content is still live. */
    | 'failed'
    /** Its write failed and its row could not be read since: it may hold either content. */
    | 'unknown';

export interface NotUndoneItem {
    readonly type: string;
    readonly name: string;
    /** The bundle member (an email template's locale), for a type that has them. */
    readonly member?: string;
    readonly reason: NotUndoneReason;
    /** A version of it stood here before the save, and is in its history. */
    readonly existedBefore: boolean;
    /** A position that stays `in_use`: the earlier names it no longer claims, because its save moved their holders. */
    readonly releasedNames?: readonly string[];
    /** As `releasedNames`, but only the stored position lost them: this process may still serve one that claims them, until it restarts. */
    readonly stillServedNames?: readonly string[];
    /** What the step threw, for the server log. */
    readonly error?: unknown;
}

export interface UndoneItem {
    readonly type: string;
    readonly name: string;
    readonly member?: string;
}

/** What a save changed beside the item's row and the undo did not take back. */
export interface LeftBehind extends UndoneItem {
    readonly what:
        | CredentialLeft
        /** Holders the rename moved to the position stay on it. */
        | 'holders'
        /** The table of an object the save created is still there, with the rows written to it. */
        | 'table'
        /** The columns and indexes the save added to, or changed in, an object's table are still there. */
        | 'columns';
    /** The earlier names the holders came from, for `holders`. */
    readonly from?: readonly string[];
    /** Those of `from` that are in use again: a position stands under each by now, so its holders were left where they are. */
    readonly inUse?: readonly string[];
    /** What the step threw, for the server log. */
    readonly error?: unknown;
}

export interface MetaItemSavesUndo {
    /** Back at the version it held before the save. */
    readonly restored: readonly UndoneItem[];
    /** Created by the save, and gone again. */
    readonly removed: readonly UndoneItem[];
    readonly notUndone: readonly NotUndoneItem[];
    /** An item of any of the three lists, or the one whose own save failed, may stand here too. */
    readonly leftBehind: readonly LeftBehind[];
}

export interface UndoableMetaItemSaves {
    /** `saveMetaItem`, with the row it replaces remembered. */
    save(request: SaveRequest): Promise<SaveReceipt>;
    /** The saved items an undo would leave where they are: changed since, new and held by people, or unreadable. Reads only. */
    keptItems(): Promise<UndoneItem[]>;
    /** The items of the package these saves did not write, drafts included. Reads only. */
    addedByOthers(): Promise<UndoneItem[]>;
    /** Put every saved item back, newest first. Never throws: what it could not put back is in the answer. */
    undo(trail: { actor?: string; message: string }): Promise<MetaItemSavesUndo>;
    /** The package was deleted with all its items instead of an undo: the rest of it, and what stays. Never throws. */
    afterPackageDeleted(): Promise<readonly LeftBehind[]>;
}

interface StoredRow { readonly hash: string; readonly body: unknown }

/** One row a save changed: what stood there, and what the save left (`null` for no row, `undefined` when it could not be read). */
interface ChangedRow {
    readonly type: string;
    readonly name: string;
    readonly member: string | undefined;
    readonly before: StoredRow | null;
    after: string | null | undefined;
}

interface SavedItem {
    readonly row: ChangedRow;
    /** The old-shape `view` rows a `form` save removed or saved again. */
    readonly formRows: readonly ChangedRow[];
    /** The body the save was given. */
    readonly item: unknown;
    /** The item's stored credentials before the save, for a type with a credential channel. */
    readonly credentials: CredentialsBefore | undefined;
    /** Whether the save is known to have stored the body's credentials. */
    readonly credentialsStored: boolean | undefined;
    /** The holders the save of a renamed position moved to it. */
    readonly holders: MovedPositionHolders | undefined;
    /** The row was already another's right after the save. */
    readonly overwritten: boolean;
    /** The save failed and left the row as it was: only what it changed beside the row is taken back. */
    readonly rowUntouched: boolean;
    /** Another write took the row first, so what stands beside it may be that write's. */
    readonly lost?: true;
}

class ChangedSince extends Error {}

/** `error` is one the save door answers a client with: nothing was written, or the write was another's. */
function isClientAnswer(error: unknown): boolean {
    const declared = error as { status?: unknown; statusCode?: unknown } | null | undefined;
    const status = typeof declared?.status === 'number' ? declared.status : declared?.statusCode;
    return typeof status === 'number' && status >= 400 && status < 500;
}

/** The one client answer the save gives after it stored the body's credentials: another write took the row first. */
const lostTheRow = (error: unknown): boolean => (error as { code?: unknown } | null | undefined)?.code === 'METADATA_CONFLICT';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const refOf = (row: Pick<ChangedRow, 'type' | 'name'>) => ({ type: row.type, name: row.name, org: 'env' }) as OverlayRef;
const shown = ({ type, name, member }: Pick<ChangedRow, 'type' | 'name' | 'member'>): UndoneItem => ({ type, name, ...memberOption(member) });
const identityOf = ({ type, name, member }: Pick<ChangedRow, 'type' | 'name' | 'member'>): string => JSON.stringify([type, name, member ?? null]);

/** What of a field its column or its index is made of. A formula has neither. */
const COLUMN_KEYS = ['type', 'required', 'unique', 'index', 'maxLength', 'precision', 'scale', 'multiple', 'columnName', 'reference'] as const;
const columnsOf = (body: unknown): Map<string, string> => new Map(
    Object.entries(isRecord(body) && isRecord(body.fields) ? body.fields : {})
        .filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]) && entry[1].type !== 'formula')
        .map(([name, field]) => [name, JSON.stringify(COLUMN_KEYS.map((key) => field[key]))]),
);

/** What the save left in the database of an `object` or an `object_extension`, `undefined` for nothing. No undo drops a table or a column. */
function storageLeft(host: Pick<ProtocolHost, 'engine'>, { row, item }: SavedItem): 'table' | 'columns' | undefined {
    if (row.type !== 'object' && row.type !== OBJECT_EXTENSION_TYPE) return undefined;
    // A federated object's table is not this platform's: a save changes nothing in it.
    const object = row.type === 'object' ? item
        : (host.engine?.registry as { getObject?(name: string): unknown } | undefined)?.getObject?.(row.name);
    if (isRecord(object) && isFederatedObject(object)) return undefined;
    if (row.type === 'object' && row.before === null) return 'table';
    const before = columnsOf(row.before?.body);
    const indexes = (body: unknown) => JSON.stringify((isRecord(body) ? body.indexes : undefined) ?? []);
    return [...columnsOf(item)].some(([name, column]) => before.get(name) !== column)
        || indexes(item) !== indexes(row.before?.body) ? 'columns' : undefined;
}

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
        // The save writes into the item it is given.
        const item = structuredClone(request.item);
        const channel = host.credentialChannelFor(type);
        const credentials = channel && await credentialsBefore(channel, { name: request.name, packageId }, row.before?.body ?? null, item);
        const recorder = type === 'position' ? positionHolderMoveRecorderOf(host.engine)?.(request.name) : undefined;
        const moved = async () => {
            try {
                const holders = await recorder?.stop();
                return holders && holders.count > 0 ? holders : undefined;
            } catch {
                // Against its contract, and it recorded nothing: the item is saved, and is undone like the others.
                return undefined;
            }
        };
        const beside = { row, formRows, item, credentials };
        try {
            const receipt = await protocol.saveMetaItem(request);
            const holders = await moved();
            const now = await stored(row);
            row.after = now?.hash ?? null;
            for (const formRow of formRows) formRow.after = (await stored(formRow))?.hash ?? null;
            const overwritten = receipt.version !== undefined && (now === null || (await host.receiptVersion(now.hash)) !== receipt.version);
            saved.push({ ...beside, credentialsStored: true, holders, overwritten, rowUntouched: false });
            return receipt;
        } catch (error) {
            const holders = await moved();
            const refused = isClientAnswer(error);
            // A save that failed after its row was written left the row there,
            // and one that failed at its row has stored its credentials.
            const now = refused ? row.before : await stored(row).catch(() => undefined);
            row.after = now === undefined ? undefined : now?.hash ?? null;
            for (const formRow of refused ? [] : formRows) formRow.after = (await stored(formRow).catch(() => formRow.before))?.hash ?? null;
            const rowUntouched = now !== undefined && row.after === (row.before?.hash ?? null);
            if (!rowUntouched || holders || (credentials && (!refused || lostTheRow(error)))) {
                saved.push({ ...beside, credentialsStored: rowUntouched || now === undefined ? undefined : true, holders, overwritten: false, rowUntouched, ...(refused && lostTheRow(error) ? { lost: true as const } : {}) });
            }
            throw error;
        }
    };

    const isChanged = async ({ row, overwritten, rowUntouched }: SavedItem): Promise<boolean> =>
        !rowUntouched && (overwritten || ((await stored(row))?.hash ?? null) !== row.after);

    /**
     * What holds a position or permission set the save created, beside the
     * holders its own rename moved to it and the positions in `going`.
     */
    const heldByOthers = async ({ row, holders, rowUntouched }: SavedItem, actor?: string, going?: ReadonlySet<string>): Promise<unknown> => {
        if (row.before !== null || rowUntouched) return undefined;
        const held = await heldNameDeleteRefusal(host, {
            singularType: row.type, name: row.name, packageId, stillShipped: false, ...(actor !== undefined ? { actor } : {}),
        });
        if (!held || (!holders && !going)) return held;
        const now = await catalogNameHolderReaderOf(host.engine, row.type)?.({ name: row.name, packageId, removing: true });
        return now !== undefined && now.count === ((await holders?.returnable()) ?? 0) && (now.pendingInvitations ?? 0) === 0
            && (now.positions ?? []).every((position) => going?.has(position)) ? undefined : held;
    };

    /**
     * A new position stays because something else names it: take the earlier
     * names its save moved holders from off its `renamedFrom`. Answers what
     * kept the served position from losing them too, if anything.
     */
    const releaseNames = async (row: ChangedRow, holders: MovedPositionHolders, trail: { actor?: string; message: string }): Promise<unknown> => {
        const now = await stored(row);
        if (!isRecord(now?.body)) throw new ChangedSince();
        const { renamedFrom, ...rest } = now.body;
        const kept = (Array.isArray(renamedFrom) ? renamedFrom : []).filter((name) => !holders.from.includes(name));
        const body = kept.length > 0 ? { ...rest, renamedFrom: kept } : rest;
        return putBack(host, packageId, { ...row, before: { hash: '', body } }, trail);
    };

    /** The rest of an item's undo, once its row is back (`rowIsBack`) or left: its credentials, its holders. */
    const settleBeside = async (item: SavedItem, rowIsBack: boolean, holdersGoBack = rowIsBack): Promise<LeftBehind[]> => {
        const told = shown(item.row);
        const left: LeftBehind[] = [];
        const channel = host.credentialChannelFor(item.row.type);
        if (channel && item.credentials) {
            for (const what of await credentialsLeft(channel, { name: item.row.name, packageId }, item.credentials, rowIsBack, item.credentialsStored)) {
                left.push({ ...told, what });
            }
        }
        if (item.holders) {
            const { stayed, inUse, error } = holdersGoBack ? await item.holders.moveBack() : { stayed: item.holders.count, inUse: undefined, error: undefined };
            if (stayed > 0) left.push({ ...told, what: 'holders', from: item.holders.from, ...(inUse ? { inUse } : {}), ...(error !== undefined ? { error } : {}) });
        }
        return left;
    };

    return {
        save,
        keptItems: async () => {
            const kept: UndoneItem[] = [];
            // A new set that only a new position of the same saves names goes with it.
            const going = new Set(saved.filter(({ row }) => row.type === 'position' && row.before === null).map(({ row }) => row.name));
            for (const item of saved) {
                if (item.row.after === undefined || (await isChanged(item)) || (await heldByOthers(item, undefined, going))) kept.push(shown(item.row));
            }
            return kept;
        },
        addedByOthers: async () => {
            const written = new Set(saved.flatMap((item) => [item.row, ...item.formRows]).map(identityOf));
            const rows = await host.engine.find('sys_metadata', {
                where: { package_id: packageId }, fields: ['type', 'name', 'state', 'bundle_member'], context: { isSystem: true },
            }) as Array<{ type?: unknown; name?: unknown; state?: unknown; bundle_member?: unknown }>;
            const added = new Map<string, UndoneItem>();
            for (const row of rows) {
                const type = canonicalMetaType(String(row.type));
                const member = typeof row.bundle_member === 'string' && row.bundle_member !== '' ? row.bundle_member : undefined;
                const identity = identityOf({ type, name: String(row.name), member });
                // These saves write published rows alone: a draft is somebody's.
                if (row.state === 'active' && written.has(identity)) continue;
                added.set(identity, shown({ type, name: String(row.name), member }));
            }
            return [...added.values()];
        },
        afterPackageDeleted: async () => {
            const left: LeftBehind[] = [];
            // The package's own objects went with their tables.
            const gone = new Set(saved.filter(({ row }) => row.type === 'object').map(({ row }) => row.name));
            for (const item of [...saved].reverse()) {
                left.push(...await settleBeside(item, !item.lost));
                if (!item.rowUntouched && !gone.has(item.row.name) && storageLeft(host, item)) left.push({ ...shown(item.row), what: 'columns' });
            }
            return left;
        },
        undo: async (trail) => {
            const restored: UndoneItem[] = [];
            const removed: UndoneItem[] = [];
            const notUndone: NotUndoneItem[] = [];
            const leftBehind: LeftBehind[] = [];
            /** New items a new item of the same saves still names: asked again once that one is gone. */
            const again: SavedItem[] = [];
            const settle = async (item: SavedItem, last: boolean): Promise<void> => {
                const told = shown(item.row);
                const existedBefore = item.row.before !== null;
                let rowIsBack = item.rowUntouched && !item.lost;
                let rowWritten = !item.rowUntouched;
                let released: Pick<NotUndoneItem, 'releasedNames' | 'stillServedNames'> = {};
                const leave = (reason: NotUndoneReason, error?: unknown) => {
                    notUndone.push({ ...told, reason, existedBefore, ...released, ...(error !== undefined ? { error } : {}) });
                };
                try {
                    if (item.row.after === undefined) {
                        // Read again: the same row as before the save is one nothing was written to.
                        const now = await stored(item.row).catch(() => undefined);
                        if (now === undefined || (now?.hash ?? null) !== (item.row.before?.hash ?? null)) leave('unknown');
                        else [rowIsBack, rowWritten] = [true, false];
                    } else if (await isChanged(item)) {
                        leave('changed_since');
                    } else if (!item.rowUntouched) {
                        const held = await heldByOthers(item, trail.actor);
                        if (held && !last) { again.push(item); return; }
                        if (held) {
                            const unserved = item.holders && await releaseNames(item.row, item.holders, trail);
                            if (item.holders) released = unserved === undefined ? { releasedNames: item.holders.from } : { stillServedNames: item.holders.from };
                            leave('in_use', unserved ?? held);
                        } else {
                            let unserved: unknown;
                            for (const row of [...item.formRows, item.row]) unserved = (await putBack(host, packageId, row, trail)) ?? unserved;
                            rowIsBack = true;
                            if (unserved !== undefined) leave('still_served', unserved);
                            else (existedBefore ? restored : removed).push(told);
                        }
                    }
                } catch (error) {
                    if (error instanceof ChangedSince) leave('changed_since');
                    else leave('failed', error);
                }
                leftBehind.push(...await settleBeside(item, rowIsBack, rowIsBack || released.releasedNames !== undefined));
                const storage = rowIsBack && rowWritten ? storageLeft(host, item) : undefined;
                if (storage) leftBehind.push({ ...told, what: storage });
            };
            for (const item of [...saved].reverse()) await settle(item, false);
            for (const item of again) await settle(item, true);
            return { restored, removed, notUndone, leftBehind };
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
    if (after === undefined || (before?.hash ?? null) === after) return undefined;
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
            if (after === null) return undefined;
            await repo.delete(refOf(row), { ...options, parentVersion: after, ...memberOption(member) });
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
