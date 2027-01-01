// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A NEW position or permission set never starts with holders, and one that has
 * holders is not deleted: the refusal of a create, or a delete, whose name
 * stored assignments still carry.
 *
 * An assignment names its position, and a grant names its permission set, by
 * NAME (ADR-0131 D4). The rule: a definition is created under a name no stored
 * assignment carries. Every write that makes a definition live through the
 * metadata door asks this first and writes nothing when it is refused:
 *
 *  - the save door, for a publish-mode save (`saveMetaItem`);
 *  - the draft → active promotion (`promoteDraftForPublish`), which the
 *    per-item publish and the package publish share;
 *  - a restore: a version rollback and a commit revert, whose shared
 *    derivation (`restoreWriteFor`) asks it of the version it is about to
 *    write. A restore under an item that is still published is an edit; one
 *    that brings a deleted item back is a create;
 *  - the draft verdict (`draftPublishJudgement`), so the author of a draft is
 *    told when the draft is saved or read, before anyone presses Publish. A
 *    draft itself is stored: it grants nothing.
 *
 * ## What a create is
 *
 * A write to a name no definition stands under. A position is one slot per
 * name in the environment (ADR-0150 D2), so any active row of the name, or an
 * item a package ships, makes the write an edit. A permission set is
 * `(package, name)`, so it is an edit only where the package the write lands
 * in already holds the set. An edit is never judged here.
 *
 * ## What a delete is
 *
 * The same rule at the other end: a definition is removed once no stored
 * assignment carries its name. It is judged where a removal leaves the name
 * undefined: the delete door (`deleteMetaItem`, an active row) and the removal
 * limb of a commit revert. A removal that leaves a shipped definition served
 * (an overlay reset, the removal of a pair's row) or another stored row of a
 * position is not one, and neither is a draft discard, a package's uninstall or
 * the delete half of a package move-in (`heldNameExemption`). For a permission set the
 * positions that hand it out count beside its grants. The refusal points to
 * deactivation, which stops the grant and keeps the holders.
 *
 * A rename is not judged where nothing is left behind: a position that stands
 * already and declares this name in `renamedFrom` takes its holders. The delete
 * door passes when it takes every one, and announces it once the old position
 * is gone, which moves them at once. A row that would stay (its person holds
 * both, or an invitation, which is never moved) keeps the refusal, and so does
 * a commit revert, which announces nothing.
 *
 * A stored datasource is judged at the same removals, and by its own owner, who
 * also says whether code defines the name: what holds it is objects, not
 * assignments (`protocol-datasource-removal.ts`).
 *
 * ## Who counts the rows
 *
 * This package does not know the assignment tables. The plugin that owns them
 * binds a reader per type to the engine (`bindCatalogNameHolderReaders`,
 * `@objectstack/core`); without one, nothing is judged. A reader that throws
 * fails the write: an unread table is not an empty one.
 *
 * ## What is not judged
 *
 *  - an application's install, uninstall and upgrade. The maintainer's rule of
 *    2026-12-21: installing an app, managed or as an editable copy, is not
 *    judged. A managed install declares its definitions through the package
 *    registry; the editable copy saves the app's items through the save door on
 *    the `package-unmanaged-import` face, which the import states and no
 *    request body reaches;
 *  - a write that carries a definition over rather than creating one: a
 *    package move-in, which removes the item and saves it into its package in
 *    one step (`carriesDefinitionOver`), and the organization-ownership
 *    ceremony, which writes the definitions of rows stored before the upgrade
 *    (`packagelessCreateProvenance`). Server code alone states either;
 *  - a kernel whose channel is the package author's own, as every authoring
 *    gate stands down there.
 *
 * ## The envelope
 *
 * `RESOURCE_CONFLICT` / 409: the body is valid, and the stored rows are what it
 * conflicts with, so the same save passes once they are removed. The sentence
 * names the object and both ways on, then the holders the writer may
 * read, up to {@link NAMED_HOLDERS_CAP}: no list in Setup starts from a name no
 * definition carries. The holders come last because a 4xx message crosses the
 * REST boundary bounded at 500 characters with its tail truncated. The number
 * is told only to a writer whose own read reaches every counted row, the rule
 * the engine's `DELETE_RESTRICTED` follows. That one compares row ids; here both
 * reads share one predicate and the writer's can only be narrower, so equal
 * counts are the same rows. Anyone else, and the draft verdict,
 * which knows no reader, is told that assignments still name it.
 */

import { catalogNameHolderReaderOf, type CatalogNameHolders } from '@objectstack/core';
import { datasourceRemovalRefusal, type RemovalRefusal } from './protocol-datasource-removal.js';
import type { ProtocolHost } from './protocol-host.js';
import { registryPackageHoldersOf } from './protocol-save-door-refusals.js';

/** The save request fields that exempt a write (module header, "What is not judged"). */
export interface HeldNameWrite {
    readonly writeFace?: string;
    readonly carriesDefinitionOver?: true;
    readonly packagelessCreateProvenance?: string;
}

export type HeldNameRefusal = Error & { code: 'RESOURCE_CONFLICT'; status: 409 };

/** The most holders the refusal names. */
export const NAMED_HOLDERS_CAP = 5;

/** The most positions the refusal of a permission set's delete names before it counts the rest. */
const NAMED_POSITIONS_CAP = 3;

/** The longest display name the refusal prints, so five of them fit the bounded message. */
const HOLDER_NAME_MAX = 40;

const TYPE_WORDS: Readonly<Record<string, string>> = { position: 'position', permission: 'permission set' };

/** Is this save one the refusal does not judge? */
export function isHeldNameExemptWrite(request: HeldNameWrite): boolean {
    return request.writeFace === 'package-unmanaged-import'
        || request.carriesDefinitionOver === true
        || request.packagelessCreateProvenance === 'organization-ownership-ceremony';
}

/** ` Holders include A, B.`, or nothing when the writer may read none of them. People, not rows: one person can hold several. */
function heldBy(held: CatalogNameHolders): string {
    const named = (held.visibleHolders ?? []).slice(0, NAMED_HOLDERS_CAP)
        .map((label) => (label.length > HOLDER_NAME_MAX ? `${label.slice(0, HOLDER_NAME_MAX - 1)}…` : label));
    return named.length === 0 ? '' : ` Holders include ${named.join(', ')}.`;
}

/** The protocol members this judge reads. */
export type HeldNameHost = Pick<ProtocolHost,
    'authoringChannel' | 'engine' | 'isArtifactBacked' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

/** …and the one it reads besides, of a removal: who owns a datasource. */
export type HeldNameRemovalHost = HeldNameHost & Pick<ProtocolHost, 'getServicesRegistry'>;

/** Does a definition already stand under the name, where this write lands? */
async function definitionStands(
    host: HeldNameHost,
    singularType: string, name: string, landsIn: string | null,
): Promise<boolean> {
    let rows: Awaited<ReturnType<typeof host.readItemActiveRows>> = [];
    try {
        rows = await host.readItemActiveRows(singularType, name);
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    if (singularType === 'permission') {
        return rows.some((row) => ((row as { package_id?: string | null }).package_id || null) === landsIn)
            || (landsIn !== null && registryPackageHoldersOf(host.engine?.registry, name).includes(landsIn));
    }
    return rows.length > 0 || host.isArtifactBacked(singularType, name);
}

/**
 * The refusal of a create whose name is still held (module header), or `undefined`.
 */
export async function heldNameCreateRefusal(
    host: HeldNameHost,
    singularType: string, name: string, landsIn: string | null | undefined, actor?: string,
): Promise<HeldNameRefusal | undefined> {
    const reader = catalogNameHolderReaderOf(host.engine, singularType);
    if (!reader || host.authoringChannel === 'package-author') return undefined;
    const packageId = landsIn || null;
    if (await definitionStands(host, singularType, name, packageId)) return undefined;
    const held = await reader({ name, packageId, ...(actor !== undefined ? { actor } : {}) });
    const told = heldNameSentence(held);
    if (!told) return undefined;
    const word = TYPE_WORDS[singularType] ?? singularType;
    return refusal(`Cannot create the ${word} "${name}": ${told.why}. ${told.first} first, or choose another name. `
        + `A new ${word} starts with no holders.${heldBy(held)}`);
}

/** What a removal takes away, as its door resolved it. */
export interface HeldNameRemoval {
    readonly singularType: string;
    readonly name: string;
    /** The package the removed row is bound to, or `null`. */
    readonly packageId: string | null;
    /** A package's shipped definition is served once the row is gone: the removal resets the item, it does not delete it. */
    readonly stillShipped: boolean;
    readonly actor?: string;
}

/** What the delete door does with a removal that passed: the position to announce once it is done. */
export interface HeldNameDeleteVerdict {
    readonly refusal?: RemovalRefusal;
    readonly renamedTo?: string;
}

/**
 * The delete door's verdict: the refusal, or the renamed position that takes
 * every holder along (module header, "What a delete is").
 */
export async function heldNameDeleteVerdict(host: HeldNameRemovalHost, removal: HeldNameRemoval): Promise<HeldNameDeleteVerdict> {
    if (removal.singularType === 'datasource') return { refusal: await heldDatasourceRefusal(host, removal) };
    const held = await heldByRemoval(host, removal);
    if (held?.renamedTo?.takesAll) return { renamedTo: held.renamedTo.name };
    const refused = held && deleteRefusal(removal, held);
    return refused ? { refusal: refused } : {};
}

/**
 * The refusal of a removal that would leave stored assignments naming a
 * definition that no longer exists (module header, "What a delete is"), or
 * `undefined`.
 */
export async function heldNameDeleteRefusal(host: HeldNameRemovalHost, removal: HeldNameRemoval): Promise<RemovalRefusal | undefined> {
    if (removal.singularType === 'datasource') return heldDatasourceRefusal(host, removal);
    const held = await heldByRemoval(host, removal);
    return held && deleteRefusal(removal, held);
}

/**
 * The refusal of a removal that leaves no datasource of the name, while objects
 * are on it. Whether code defines the name is the owner's to say, so
 * `stillShipped`, this package's own test of it, is not asked.
 */
async function heldDatasourceRefusal(host: HeldNameRemovalHost, removal: HeldNameRemoval): Promise<RemovalRefusal | undefined> {
    if (host.authoringChannel === 'package-author' || await anotherRowStands(host, removal)) return undefined;
    return datasourceRemovalRefusal(host, removal.name);
}

/** One slot per name: another stored row of the name still defines it. */
async function anotherRowStands(host: HeldNameHost, { singularType, name, packageId }: HeldNameRemoval): Promise<boolean> {
    const rows = await host.readItemActiveRows(singularType, name);
    return rows.some((row) => ((row as { package_id?: string | null }).package_id || null) !== packageId);
}

/** What holds the name a removal leaves undefined, or `undefined` where the removal is not judged. */
async function heldByRemoval(host: HeldNameHost, removal: HeldNameRemoval): Promise<CatalogNameHolders | undefined> {
    const { singularType, name, packageId, actor } = removal;
    const reader = catalogNameHolderReaderOf(host.engine, singularType);
    if (!reader || host.authoringChannel === 'package-author' || removal.stillShipped) return undefined;
    if (singularType === 'position' && await anotherRowStands(host, removal)) return undefined;
    return reader({ name, packageId, removing: true, ...(actor !== undefined ? { actor } : {}) });
}

function deleteRefusal({ singularType, name }: HeldNameRemoval, held: CatalogNameHolders): HeldNameRefusal | undefined {
    const told = heldNameSentence(held);
    if (!told) return undefined;
    const word = TYPE_WORDS[singularType] ?? singularType;
    return refusal(`Cannot delete the ${word} "${name}": ${told.why}. ${told.first} first, or deactivate the ${word} instead: `
        + `it then grants nothing.${renameHint(singularType, held)}${heldBy(held)}`);
}

/** How to rename a held position, or why the rename that stands does not free the name. */
function renameHint(singularType: string, held: CatalogNameHolders): string {
    if (singularType !== 'position') return '';
    return held.renamedTo && !held.renamedTo.takesAll
        ? ` Its rename to "${held.renamedTo.name}" would not take all of them along.`
        : ' To rename it, first publish the new position with this name in renamedFrom.';
}

const refusal = (message: string): HeldNameRefusal =>
    Object.assign(new Error(message), { code: 'RESOURCE_CONFLICT' as const, status: 409 as const });

/** What holds the name, and what to do first; `undefined` when nothing does. */
function heldNameSentence(held: CatalogNameHolders): { why: string; first: string } | undefined {
    const invited = held.pendingInvitations ?? 0;
    const positions = held.positions ?? [];
    const why: string[] = [];
    const first: string[] = [];
    if (held.count > 0) {
        const one = held.countDisclosable === true && held.count === 1;
        const many = held.countDisclosable === true ? `${held.count} assignments` : 'assignments';
        why.push(`${one ? '1 assignment still names' : `${many} still name`} it (${held.object})`);
        first.push(`remove ${one ? 'that assignment' : 'those assignments'}`);
    }
    if (invited > 0) {
        const one = held.pendingInvitationsDisclosable === true && invited === 1;
        const many = held.pendingInvitationsDisclosable === true ? `${invited} pending invitations` : 'pending invitations';
        why.push(`${one ? '1 pending invitation assigns' : `${many} assign`} it on acceptance`);
        first.push(`cancel ${one ? 'that invitation' : 'those invitations'}`);
    }
    if (positions.length > 0) {
        const named = positions.slice(0, NAMED_POSITIONS_CAP).map((position) => `"${position}"`).join(', ');
        const more = positions.length - NAMED_POSITIONS_CAP;
        why.push(`${positions.length === 1 ? 'the position' : 'the positions'} ${named}${more > 0 ? ` and ${more} more` : ''} `
            + `${positions.length === 1 ? 'hands' : 'hand'} it out`);
        first.push(`take it out of ${positions.length === 1 ? 'that position' : 'those positions'}`);
    }
    if (why.length === 0) return undefined;
    const remedy = first.join(' and ');
    return { why: why.join(', and '), first: `${remedy.charAt(0).toUpperCase()}${remedy.slice(1)}` };
}
