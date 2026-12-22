// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A NEW position or permission set never starts with holders: the refusal of a
 * create whose name stored assignments still carry.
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
 * ## Who counts the rows
 *
 * This package does not know the assignment tables. The plugin that owns them
 * binds a reader per type to the engine (`bindCatalogNameHolderReaders`,
 * `@objectstack/core`); without one, nothing is judged. A reader that throws
 * fails the write: an unread table is not an empty one.
 *
 * ## What is not judged
 *
 *  - an application's install, uninstall and upgrade, which declare
 *    definitions through the package registry or the `package-unmanaged-import`
 *    face;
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
 * gives the count, the object and both ways on, then the holders the writer may
 * read, up to {@link NAMED_HOLDERS_CAP}: no list in Setup starts from a name no
 * definition carries. The holders come last because a 4xx message crosses the
 * REST boundary bounded at 500 characters with its tail truncated.
 */

import { catalogNameHolderReaderOf, type CatalogNameHolders } from '@objectstack/core';
import type { ProtocolHost } from './protocol-host.js';
import { registryPackageHoldersOf } from './protocol-save-door-refusals.js';

/** The save request fields that exempt a write (module header, "What is not judged"). */
export interface HeldNameWrite {
    readonly writeFace?: string;
    readonly carriesDefinitionOver?: true;
    readonly packagelessCreateProvenance?: string;
}

export type HeldNameRefusal = Error & { code: 'RESOURCE_CONFLICT'; status: 409 };

/** How many holders the refusal names before it counts the rest. */
export const NAMED_HOLDERS_CAP = 5;

/** The longest display name the refusal prints, so five of them fit the bounded message. */
const HOLDER_NAME_MAX = 40;

const TYPE_WORDS: Readonly<Record<string, string>> = { position: 'position', permission: 'permission set' };

/** Is this save one the refusal does not judge? */
export function isHeldNameExemptWrite(request: HeldNameWrite): boolean {
    return request.writeFace === 'package-unmanaged-import'
        || request.carriesDefinitionOver === true
        || request.packagelessCreateProvenance === 'organization-ownership-ceremony';
}

/** ` Held by A, B and 3 more.`, or nothing when the writer may read none of them. */
function heldBy(held: CatalogNameHolders): string {
    const named = (held.visibleHolders ?? []).slice(0, NAMED_HOLDERS_CAP)
        .map((label) => (label.length > HOLDER_NAME_MAX ? `${label.slice(0, HOLDER_NAME_MAX - 1)}…` : label));
    if (named.length === 0) return '';
    const more = held.count - named.length;
    return more > 0 ? ` Held by ${named.join(', ')} and ${more} more.` : ` Held by ${named.join(', ')}.`;
}

/** The protocol members this judge reads. */
export type HeldNameHost = Pick<ProtocolHost,
    'authoringChannel' | 'engine' | 'isArtifactBacked' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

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
    const invited = held.pendingInvitations ?? 0;
    if (held.count <= 0 && invited <= 0) return undefined;
    const word = TYPE_WORDS[singularType] ?? singularType;
    const why: string[] = [];
    const first: string[] = [];
    if (held.count > 0) {
        why.push(`${held.count === 1 ? '1 assignment still names' : `${held.count} assignments still name`} it (${held.object}, every organization counted)`);
        first.push(`remove ${held.count === 1 ? 'that assignment' : 'those assignments'}`);
    }
    if (invited > 0) {
        why.push(`${invited === 1 ? '1 pending invitation assigns' : `${invited} pending invitations assign`} it on acceptance`);
        first.push(`cancel ${invited === 1 ? 'that invitation' : 'those invitations'}`);
    }
    const remedy = first.join(' and ');
    return Object.assign(new Error(
        `Cannot create the ${word} "${name}": ${why.join(', and ')}. `
        + `${remedy.charAt(0).toUpperCase()}${remedy.slice(1)} first, or choose another name. `
        + `A new ${word} starts with no holders.${heldBy(held)}`,
    ), { code: 'RESOURCE_CONFLICT' as const, status: 409 as const });
}
