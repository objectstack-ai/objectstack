// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44074] A refused install of a paired customization package
 * (`MarketplaceInstallLocalPlugin.installCustomizationPair`) changes nothing.
 * What that takes beside the plugin's own steps, and the words it is told in.
 *
 * Before it, the items were saved one by one and the first refusal ended the
 * install: the items before it had replaced the administrator's own and stayed
 * live, and the next problem was met only on the next try.
 *
 *  - THE CHECK ({@link checkPairItems}): the save door is asked about every
 *    item, in the order the install writes them, before the first is written.
 *    The judge is the save door itself, stopped at its write
 *    (`@objectstack/metadata-protocol`'s `judgeMetaItemSave`), and it is told
 *    the file's items before the one it judges, so items of one file may need
 *    each other. ⛔ No check of a part of the door's refusals stands here.
 *    A refused item counts as there for the ones after it: what only follows
 *    from its refusal is not a second problem.
 *  - THE UNDO's words ({@link undoSentences}): a write can still fail after a
 *    clean check (two items of the file conflict, the store fails), and the
 *    install then puts back what it wrote (`undoableMetaItemSaves`). What
 *    could not be put back is named, with what is live now and what to do.
 */

import {
    clientFacingFailureText,
    judgeMetaItemSave,
    type MetaItemSavesUndo,
    type NotUndoneItem,
    type ObjectStackProtocolImplementation,
} from '@objectstack/metadata-protocol';
import { resolveThrownHttpError } from '@objectstack/types';
import type { PairInstallItem, PairVersionGapNotice } from './marketplace-install-local-customization-pair.js';

/** One item the install would be refused at, as `details.refused[]` carries it: the organization package's shape, and the save's `issues`. */
export interface PairItemRefusal {
    type: string;
    name: string;
    /** Where the item stands in the file. */
    path: string;
    /** The save door's own code. */
    code: string;
    /** The save door's own sentence. */
    message: string;
    /** The save door's own findings, when it answers any. */
    issues?: unknown[];
}

/** A refused item with what its answer is built from. */
export interface RefusedPairItem {
    item: PairInstallItem;
    refusal: PairItemRefusal;
    error: unknown;
    status: number;
}

export type PairInstallCheck =
    /** Nothing refuses the file. Its writes answer for what the check leaves to them. */
    | { outcome: 'clean' }
    | { outcome: 'refused'; refused: [RefusedPairItem, ...RefusedPairItem[]] }
    /** The check itself failed at `item` (a store that cannot be read): nothing is known about the file. */
    | { outcome: 'failed'; item: PairInstallItem; error: unknown };

/**
 * Ask the save door about every item, in the order the install writes them,
 * and write none. `refusalText` is the door's own reading of a refusal's
 * sentence, so an item is told here what its save would be told.
 */
export async function checkPairItems(args: {
    protocol: ObjectStackProtocolImplementation;
    packageId: string;
    items: readonly PairInstallItem[];
    actor: string | null;
    refusalText: (error: unknown, resolved: { status: number }, fallback: string) => string;
}): Promise<PairInstallCheck> {
    const { protocol, packageId, items, actor, refusalText } = args;
    const refused: RefusedPairItem[] = [];
    for (const [at, item] of items.entries()) {
        const { type, name, path } = item;
        let error: unknown;
        try {
            const verdict = await judgeMetaItemSave(protocol, {
                type, name, item: item.item, mode: 'publish', packageId, ...(actor ? { actor } : {}),
            }, items.slice(0, at));
            if (verdict.accepted) continue;
            error = verdict.error;
        } catch (thrown) {
            return { outcome: 'failed', item, error: thrown };
        }
        const resolved = resolveThrownHttpError(error, 500);
        // No verdict on the item: the file is not judged by halves.
        if (resolved.status >= 500) return { outcome: 'failed', item, error };
        const issues = (error as { issues?: unknown } | undefined)?.issues;
        refused.push({
            item, error, status: resolved.status,
            refusal: {
                type, name, path,
                code: resolved.code,
                message: refusalText(error, resolved, `${type} '${name}' cannot be saved here`),
                ...(Array.isArray(issues) && issues.length > 0 ? { issues: [...issues] } : {}),
            },
        });
    }
    const [first, ...rest] = refused;
    return first === undefined ? { outcome: 'clean' } : { outcome: 'refused', refused: [first, ...rest] };
}

/** An item with its place in the file, as every sentence here names it. */
const placed = ({ type, name, path }: { type: string; name: string; path: string }): string => `${type} '${name}' (\`${path}\`)`;
const unended = (sentence: string): string => sentence.replace(/[.\s]+$/, '');

/**
 * What a check that did not pass left here. The ensure door runs before the
 * check, because the save door judges an item against its package, so a
 * package that did not exist was made and removed again. `residue` is what
 * kept it from being removed.
 */
function nothingChanged(packageId: string, residue: string | undefined): string {
    return residue === undefined
        ? 'Nothing was changed: every item is checked before the first one is written.'
        : 'No item was written. The package did not exist here, and the empty one the check needed could NOT be removed '
            + `again (${residue}): delete the package '${packageId}' to finish.`;
}

/**
 * The body of a refused check: the first refused item's own code (its status
 * is the answer's), and every refused item in the message and in
 * `details.refused`. `details.failed` is the first of them, as the answer of
 * a failed write names its item. `written` is empty and `notWritten` lists
 * every other item of the file.
 */
export function pairCheckRefusalBody(args: {
    packageId: string;
    items: readonly PairInstallItem[];
    refused: readonly [RefusedPairItem, ...RefusedPairItem[]];
    residue: string | undefined;
    /** [S43, ruling A] What the file names that the installed app lacks, told beside an item that names it. */
    versionGapOf: (item: PairInstallItem) => PairVersionGapNotice | undefined;
}) {
    const { packageId, items, refused, residue, versionGapOf } = args;
    const [first] = refused;
    const gaps = refused.map(({ item }) => versionGapOf(item));
    const gapAt = gaps.findIndex((gap) => gap !== undefined);
    const sentences = refused.map(({ item, refusal }, at) =>
        `${placed(item)}: ${unended(refusal.message)}.${at === gapAt ? ` ${gaps[at]!.describe}` : ''}`);
    return {
        success: false,
        error: {
            code: first.refusal.code,
            message: `Package '${packageId}' was not installed: ${refused.length} of its ${items.length} `
                + `item${items.length > 1 ? 's' : ''} cannot be saved here. ${sentences.join(' ')} ${nothingChanged(packageId, residue)} `
                + `Correct the named item${refused.length > 1 ? 's' : ''} in the file, or take ${refused.length > 1 ? 'them' : 'it'} out of it, and `
                + 'install again.',
            details: {
                failed: { type: first.item.type, name: first.item.name, path: first.item.path },
                refused: refused.map(({ refusal }) => refusal),
                written: [],
                notWritten: items.filter((item) => item !== first.item).map(({ type, name }) => ({ type, name })),
                ...causeOf(first.error),
                ...(gapAt >= 0 ? { versionGap: gaps[gapAt] } : {}),
            },
        },
    };
}

/** The body of a check that failed before it had judged the file. The caller logs the reason. */
export function pairCheckFailureBody(args: {
    packageId: string; items: readonly PairInstallItem[]; item: PairInstallItem; code: string; residue: string | undefined;
}) {
    const { packageId, items, item, code, residue } = args;
    return {
        success: false,
        error: {
            code,
            message: `Package '${packageId}' was not installed: ${placed(item)} could not be checked; the reason is in the server log. `
                + `${nothingChanged(packageId, residue)} Install again once the cause is resolved.`,
            details: {
                failed: { type: item.type, name: item.name, path: item.path },
                written: [],
                notWritten: items.filter((other) => other !== item).map(({ type, name }) => ({ type, name })),
            },
        },
    };
}

/** A refusal's own `details`, as `details.cause`. */
export function causeOf(error: unknown): { cause?: Record<string, unknown> } {
    const details = (error as { details?: unknown } | undefined)?.details;
    return details !== null && typeof details === 'object' && !Array.isArray(details) ? { cause: details as Record<string, unknown> } : {};
}

/** Remove the package this install created. Answers what kept it from going, `undefined` when it is gone. */
export async function removeCreatedPair(
    deletePackage: (request: { packageId: string; actor?: string }) => Promise<{ failedCount: number }>,
    packageId: string,
    actor: string | null,
): Promise<string | undefined> {
    try {
        const removed = await deletePackage({ packageId, ...(actor ? { actor } : {}) });
        return removed.failedCount > 0 ? `${removed.failedCount} of its items could not be removed` : undefined;
    } catch (error) {
        return `its deletion failed: ${clientFacingFailureText(error, 'deletion failed')}`;
    }
}

/** One item the undo did not put back: what happened, what is live now, what to do. */
function notUndoneSentence(item: NotUndoneItem): string {
    const named = `${item.type} '${item.name}'${item.member !== undefined ? ` (${item.member})` : ''}`;
    const earlier = 'The version from before this install is in its history';
    switch (item.reason) {
        case 'changed_since':
            return `${named} was changed by somebody after this install wrote it, so it was left as it is now.`
                + (item.existedBefore ? ` ${earlier}.` : '');
        case 'in_use':
            return `${named} is new from this file and people hold it already, so it was left in place, with the file's content live. `
                + 'Take it away from them and delete it if it should not stay.';
        case 'credential_replaced':
            return `${named} is back as it was, except its credential: the one in the file is in force now. Enter the earlier one again.`;
        case 'still_served':
            return `${named} is stored as it was, but this server may still show the file's content for it. Restart the server.`;
        case 'failed':
            return `${named} could not be put back, so the file's content for it is still live. `
                + (item.existedBefore ? `${earlier}: restore it from there.` : 'It did not exist before this install: delete it.');
    }
}

/** What no undo takes back of the items this install had written, `''` when it had written none. Starts with a space. `tablesGone`: its own objects went with their tables. */
export function wasLiveSentence(written: ReadonlyArray<{ type: string }>, tablesGone = false): string {
    if (written.length === 0) return '';
    return ' What it wrote was live for a short time, so a flow may have run on it'
        + (written.some(({ type }) => (type === 'object' && !tablesGone) || type === 'object_extension')
            ? ', and a column that a new field added stays in its table.' : '.');
}

/** What the undo did, in the answer's message. `written` are the items this install had written, in its order. */
export function undoSentences(undo: MetaItemSavesUndo, written: ReadonlyArray<{ type: string }>): string {
    const back = undo.restored.length + undo.removed.length;
    const count = (n: number) => `${n} item${n === 1 ? '' : 's'}`;
    if (back + undo.notUndone.length === 0) return 'Nothing was written before it, so nothing changed.';
    if (undo.notUndone.length === 0) {
        return `The ${count(back)} this install had written before it ${back === 1 ? 'was' : 'were'} put back, so everything reads as it did `
            + `before the install.${wasLiveSentence(written)}`;
    }
    return `Of the ${count(back + undo.notUndone.length)} this install had written before it, ${back} ${back === 1 ? 'was' : 'were'} put back `
        + `and ${undo.notUndone.length} ${undo.notUndone.length === 1 ? 'was' : 'were'} not. ${undo.notUndone.map(notUndoneSentence).join(' ')}${wasLiveSentence(written)}`;
}

/** What the undo did, as `details.undone`. */
export function undoneDetails(undo: MetaItemSavesUndo) {
    return {
        restored: [...undo.restored],
        removed: [...undo.removed],
        notUndone: undo.notUndone.map((item) => ({
            type: item.type, name: item.name, ...(item.member !== undefined ? { member: item.member } : {}),
            reason: item.reason, message: notUndoneSentence(item),
        })),
    };
}
