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
 *    could not be put back is named, with what is live now and what to do;
 *    so is what a save changed beside its item ({@link leftBehindSentences}),
 *    and an item somebody else added to a package this install created
 *    ({@link addedMeanwhile}): that package stays, for the item.
 *  - [#46731] THE DEPENDENCIES the file declares ({@link declareFileDependencies})
 *    are declared on the pair before the check, which judges each item by them,
 *    and are taken back with the rest.
 */

import {
    clientFacingFailureText,
    judgeMetaItemSave,
    type LeftBehind,
    type MetaItemSavesUndo,
    type NotUndoneItem,
    type ObjectStackProtocolImplementation,
    type UndoableMetaItemSaves,
    type UndoneItem,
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
 * What an item of the file states beside its body, in the check and in the
 * write alike, of a pair and of the organization customization package.
 *
 *  - An object extension: `force`. The file replaces the extension that
 *    package holds here, and one that moved from one field to another drops
 *    the old field by design; this route has no way for the installer to
 *    answer the save door's question about it. An `object` is asked, as before.
 *  - Both: `carriesDefinitionOver`. A unique rule in the file is its author's,
 *    not the installer's, so the save door does not refuse it over rows that
 *    repeat the key here. The index is then not built; the schema sync logs
 *    that, and `os migrate plan` lists it.
 */
export const fileItemTerms = (type: string): { force?: true; carriesDefinitionOver?: true } => ({
    ...(type === 'object_extension' ? { force: true } : {}),
    ...(type === 'object_extension' || type === 'object' ? { carriesDefinitionOver: true } : {}),
});

/**
 * [#46730] The objects the file writes, stated beside each item in the check
 * and in the write alike: the items go in one at a time, so a field may point
 * at an object written after it, and two objects at each other. [#48246] And
 * the datasets it writes, for a chart written before its own.
 */
export const plannedObjectsOf = (
    items: readonly PairInstallItem[],
): { plannedObjectNames?: readonly string[]; plannedDatasetNames?: readonly string[] } => {
    const namesOf = (wanted: string): string[] => items.filter(({ type }) => type === wanted).map(({ name }) => name);
    const objects = namesOf('object');
    const datasets = namesOf('dataset');
    return {
        ...(objects.length > 0 ? { plannedObjectNames: objects } : {}),
        ...(datasets.length > 0 ? { plannedDatasetNames: datasets } : {}),
    };
};

/** What {@link declareFileDependencies} did. */
export interface DeclaredFileDependencies {
    /** The packages the pair did not declare before, in the file's order. */
    readonly added: readonly string[];
    /** Take them back. Answers why it could not, or `undefined`. */
    readonly undo: () => Promise<string | undefined>;
}

/**
 * [#46731] Declare on the pair the packages the file's manifest declares and
 * the pair does not. The ensure door declares the App alone, and the save door
 * judges every item by what the pair declares, so a file exported from a pair
 * that uses another app's object would be refused for a dependency it states.
 * The install has checked that each is installed here (ADR-0141 D2). One the
 * pair declares already keeps its range, and none is removed: an install adds
 * to a pair. A host whose protocol cannot edit a manifest adds none.
 *
 * `pairManifest` reads the pair's manifest as it is now: the undo removes what
 * this install added and keeps what somebody declared in the meantime.
 */
export async function declareFileDependencies(
    protocol: Partial<Pick<ObjectStackProtocolImplementation, 'updatePackage'>>,
    packageId: string,
    pairManifest: () => unknown,
    fileManifest: unknown,
): Promise<DeclaredFileDependencies> {
    const held = dependenciesOf(pairManifest());
    const missing = Object.entries(dependenciesOf(fileManifest)).filter(([id]) => held[id] === undefined);
    if (missing.length === 0 || typeof protocol.updatePackage !== 'function') return { added: [], undo: async () => undefined };
    const declare = (dependencies: Record<string, string>) => protocol.updatePackage!({ packageId, patch: { dependencies } });
    await declare({ ...held, ...Object.fromEntries(missing) });
    return {
        added: missing.map(([id]) => id),
        undo: async () => {
            try {
                const now = Object.entries(dependenciesOf(pairManifest()));
                await declare(Object.fromEntries(now.filter(([id, range]) => !missing.some(([added, as]) => added === id && as === range))));
                return undefined;
            } catch (error) {
                return clientFacingFailureText(error, 'the edit of the package failed');
            }
        },
    };
}

/** A manifest's `dependencies`, or none where it states no record. */
function dependenciesOf(manifest: unknown): Record<string, string> {
    const declared = (manifest as { dependencies?: unknown } | null | undefined)?.dependencies;
    return declared !== null && typeof declared === 'object' && !Array.isArray(declared) ? { ...declared as Record<string, string> } : {};
}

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
    const planned = plannedObjectsOf(items);
    for (const [at, item] of items.entries()) {
        const { type, name, path } = item;
        let error: unknown;
        try {
            const verdict = await judgeMetaItemSave(protocol, {
                type, name, item: item.item, mode: 'publish', packageId, ...planned, ...fileItemTerms(type), ...(actor ? { actor } : {}),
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

/** `type 'name'`, with its bundle member. */
const named = ({ type, name, member }: UndoneItem): string => `${type} '${name}'${member !== undefined ? ` (${member})` : ''}`;
const andList = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
/** The most added items the sentence names; `details.addedMeanwhile` lists them all. */
const ADDED_NAMED = 5;

/** The package this install created stays, because somebody else added items to it meanwhile. */
function staysForAdded(packageId: string, added: readonly UndoneItem[]): string {
    const more = added.length - ADDED_NAMED;
    return `The package '${packageId}' did not exist here before; it stays, because somebody added `
        + `${andList([...added.slice(0, ADDED_NAMED).map(named), ...(more > 0 ? [`${more} more`] : [])])} to it in the meantime.`;
}

/** What became of the package a check needed, when the check did not pass. */
export interface CheckedPairAfterwards {
    /** What kept a package this install created from being removed again. */
    residue?: string;
    /** What somebody else added to it meanwhile: it stays, for these. */
    added?: readonly UndoneItem[];
}

/**
 * What a check that did not pass left here. The ensure door runs before the
 * check, because the save door judges an item against its package, so a
 * package that did not exist was made and removed again. `residue` is what
 * kept it from being removed.
 */
function nothingChanged(packageId: string, { residue, added = [] }: CheckedPairAfterwards): string {
    if (added.length > 0) return `No item of the file was written. ${staysForAdded(packageId, added)}`;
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
    pair: CheckedPairAfterwards;
    /** [S43, ruling A] What the file names that the installed app lacks, told beside an item that names it. */
    versionGapOf: (item: PairInstallItem) => PairVersionGapNotice | undefined;
}) {
    const { packageId, items, refused, pair, versionGapOf } = args;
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
                + `item${items.length > 1 ? 's' : ''} cannot be saved here. ${sentences.join(' ')} ${nothingChanged(packageId, pair)} `
                + `Correct the named item${refused.length > 1 ? 's' : ''} in the file, or take ${refused.length > 1 ? 'them' : 'it'} out of it, and `
                + 'install again.',
            details: {
                failed: { type: first.item.type, name: first.item.name, path: first.item.path },
                refused: refused.map(({ refusal }) => refusal),
                written: [],
                notWritten: items.filter((item) => item !== first.item).map(({ type, name }) => ({ type, name })),
                ...addedDetails(pair.added),
                ...causeOf(first.error),
                ...(gapAt >= 0 ? { versionGap: gaps[gapAt] } : {}),
            },
        },
    };
}

/** The body of a check that failed before it had judged the file. The caller logs the reason. */
export function pairCheckFailureBody(args: {
    packageId: string; items: readonly PairInstallItem[]; item: PairInstallItem; code: string; pair: CheckedPairAfterwards;
}) {
    const { packageId, items, item, code, pair } = args;
    return {
        success: false,
        error: {
            code,
            message: `Package '${packageId}' was not installed: ${placed(item)} could not be checked; the reason is in the server log. `
                + `${nothingChanged(packageId, pair)} Install again once the cause is resolved.`,
            details: {
                failed: { type: item.type, name: item.name, path: item.path },
                written: [],
                notWritten: items.filter((other) => other !== item).map(({ type, name }) => ({ type, name })),
                ...addedDetails(pair.added),
            },
        },
    };
}

/** The items somebody else added to a package this install created, as `details.addedMeanwhile`; absent for none. */
export const addedDetails = (added: readonly UndoneItem[] | undefined): { addedMeanwhile?: UndoneItem[] } =>
    (added !== undefined && added.length > 0 ? { addedMeanwhile: [...added] } : {});

/** What somebody else added to the package beside what `saves` wrote, or what kept that from being read. */
export async function addedMeanwhile(saves: Pick<UndoableMetaItemSaves, 'addedByOthers'>): Promise<{ added: UndoneItem[]; unread?: string }> {
    try {
        return { added: await saves.addedByOthers() };
    } catch (error) {
        return { added: [], unread: `what it holds could not be read: ${clientFacingFailureText(error, 'the read failed')}` };
    }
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
    const earlier = 'The version from before this install is in its history';
    switch (item.reason) {
        case 'changed_since':
            return `${named(item)} was changed by somebody after this install wrote it, so it was left as it is now.`
                + (item.existedBefore ? ` ${earlier}.` : '');
        case 'in_use':
            return `${named(item)} is new from this file, and people hold it already, or an invitation or a position names it, so it was left in place, with the file's content live. `
                + (item.releasedNames?.length ? `Only its earlier name${item.releasedNames.length > 1 ? 's' : ''} ${quoted(item.releasedNames)} `
                    + `${item.releasedNames.length > 1 ? 'were' : 'was'} taken off it, so that no restart or later install moves anybody from there to it again. ` : '')
                + (item.stillServedNames?.length ? `Its earlier name${item.stillServedNames.length > 1 ? 's' : ''} ${quoted(item.stillServedNames)} `
                    + `${item.stillServedNames.length > 1 ? 'were' : 'was'} taken off what is stored, but this server may still use it with `
                    + `${item.stillServedNames.length > 1 ? 'them' : 'it'}, so nobody was moved back. Restart the server. ` : '')
                + 'Take it away there and delete it if it should not stay.';
        case 'still_served':
            return `${named(item)} is stored as it was, but this server may still show the file's content for it. Restart the server.`;
        case 'failed':
            return `${named(item)} could not be put back, so the file's content for it is still live. `
                + (item.existedBefore ? `${earlier}: restore it from there.` : 'It did not exist before this install: delete it.');
        case 'unknown':
            return `${named(item)} could not be read again after its write failed, so it may hold the file's content. Open it and compare. `
                + (item.existedBefore ? `${earlier}.` : 'It did not exist before this install.');
    }
}

const quoted = (names: readonly string[]): string => andList(names.map((name) => `'${name}'`));

/** Why holders of a renamed position were not moved back. */
function holdersStayed({ from = [], inUse = [] }: LeftBehind): string {
    const changed = 'somebody changed that position or their assignment in the meantime, or a write failed';
    if (inUse.length === 0) return changed;
    const [are, their] = inUse.length > 1 ? ['are', 'their'] : ['is', 'its'];
    return `position ${quoted(inUse)} ${are} in use again, so ${their} holders were left where they are`
        + (inUse.length < from.length ? `. Where a holder of another earlier name stayed, ${changed}` : '');
}

/** One thing a save changed beside its item that is not as it was: what it is now, what to do. */
function leftBehindSentence(left: LeftBehind): string {
    switch (left.what) {
        case 'credential_removed':
            return `A stored credential of ${named(left)} was removed and cannot be put back: it has to be entered again.`;
        case 'credential_replaced':
            return `A stored credential of ${named(left)} was replaced by the one in the file, and the earlier one cannot be put back: `
                + 'it has to be entered again.';
        case 'credential_unknown':
            return `A stored credential of ${named(left)} may not be the one it had before this install: it has to be entered again.`;
        case 'holders':
            return `Not everyone who held position ${quoted(left.from ?? [])} before this install was moved back from '${left.name}': ${holdersStayed(left)}. `
                + 'Look at the assignments of both names.';
        case 'table':
            return `The database table of the new object '${left.name}' stays, with what was written to it.`;
        case 'columns':
            return `What this install added to or changed in the database table of object '${left.name}' stays there: columns and indexes.`;
    }
}

/** What the saves changed beside their items and is not as it was. Starts with a space, `''` for nothing. */
export const leftBehindSentences = (left: readonly LeftBehind[]): string => left.map((one) => ` ${leftBehindSentence(one)}`).join('');

/** What no undo takes back of the items this install had written, `''` when it had written none. Starts with a space. */
export function wasLiveSentence(written: readonly unknown[]): string {
    return written.length === 0 ? '' : ' What it wrote was live for a short time, so a flow or a hook may have run on it.';
}

/** What the undo did, in the answer's message. `written` are the items this install had written, in its order. */
export function undoSentences(undo: MetaItemSavesUndo, written: readonly unknown[]): string {
    const back = undo.restored.length + undo.removed.length;
    const total = back + undo.notUndone.length;
    const count = (n: number) => `${n} item${n === 1 ? '' : 's'}`;
    const rest = `${wasLiveSentence(written)}${leftBehindSentences(undo.leftBehind)}`;
    if (total === 0) return undo.leftBehind.length === 0 ? 'Nothing was written before it, so nothing changed.' : `No item was changed.${rest}`;
    if (undo.notUndone.length === 0) {
        const asBefore = undo.leftBehind.every(({ what }) => what === 'table' || what === 'columns');
        return `The ${count(back)} this install had written ${back === 1 ? 'was' : 'were'} put back`
            + `${asBefore ? ', so every item reads as it did before the install' : ''}.${rest}`;
    }
    return `Of the ${count(total)} this install had written, ${back} ${back === 1 ? 'was' : 'were'} put back `
        + `and ${undo.notUndone.length} ${undo.notUndone.length === 1 ? 'was' : 'were'} not. ${undo.notUndone.map(notUndoneSentence).join(' ')}${rest}`;
}

/** A package this install created and did not remove again: why it stays. */
export function createdPairStays(packageId: string, added: readonly UndoneItem[]): string {
    return added.length > 0 ? staysForAdded(packageId, added)
        : `The package '${packageId}' did not exist here before; it stays, because it holds what was left.`;
}

const leftBehindDetails = (left: readonly LeftBehind[]) => left.map((one) => ({
    type: one.type, name: one.name, ...(one.member !== undefined ? { member: one.member } : {}),
    what: one.what, ...(one.from !== undefined ? { from: [...one.from] } : {}), ...(one.inUse !== undefined ? { inUse: [...one.inUse] } : {}), message: leftBehindSentence(one),
}));

/** What the undo did, as `details.undone`. */
export function undoneDetails(undo: MetaItemSavesUndo) {
    return {
        restored: [...undo.restored],
        removed: [...undo.removed],
        notUndone: undo.notUndone.map((item) => ({
            type: item.type, name: item.name, ...(item.member !== undefined ? { member: item.member } : {}),
            reason: item.reason, message: notUndoneSentence(item),
        })),
        leftBehind: leftBehindDetails(undo.leftBehind),
    };
}
