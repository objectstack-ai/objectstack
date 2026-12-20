// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The body of
 * `ObjectStackProtocolImplementation#writePermissionSetAdjustment`: THE ONE
 * WRITE of a customer's adjustment of an installed app's permission set, the
 * `permission_extension` row of the app's paired `.custom` package. The Setup
 * door (`PUT /security/permission-sets/:name/adjustment`,
 * `@objectstack/runtime`) calls it after it has judged the edit: the cells
 * that differ worked out against the app's set, the audience floor held, a
 * widening confirmed, the stored row read back as the one the difference was
 * worked out against. This method writes what the door decided:
 *
 *  - a row to store: saved as a draft of the pair (`parentVersion: null`, so
 *    a draft stored meanwhile answers `409`), then published with the note
 *    and the actor, pinned to the draft it wrote and to the active row it
 *    replaces (`parentVersion`), so the history version carries both. A
 *    publish that fails discards the draft it wrote, and its failure is the
 *    answer;
 *  - no row (`item: null`): the published row is deleted, pinned to the row
 *    the door read.
 *
 * Each write goes through the save, publish or delete door, so every gate
 * they ask judges it (`permissionExtensionItemRefusal` among them), the
 * history row and the audit row are written, and the write-through serves it
 * at once. They carry the module-private pass the generic doors' judge reads
 * (`protocol-permission-set-adjustment-judge.ts`), which no request shape and
 * no published type declares: any other write of a changed row is refused
 * there.
 */

import type { ProtocolHost } from './protocol-host.js';
import { asPermissionSetAdjustmentWrite } from './protocol-permission-set-adjustment-judge.js';
import { ProtocolDiffDeleteLoadFacet } from './protocol-diff-delete-load.js';
import { ProtocolHistoryAndPublishFacet } from './protocol-history-and-publish.js';

const PERMISSION_EXTENSION_TYPE = 'permission_extension';

/** What the Setup door asks to be written. */
export interface PermissionSetAdjustmentWriteRequest {
    /** The permission set the row adjusts: the row's name. */
    name: string;
    /** The app's paired `.custom` package the row is stored in. */
    packageId: string;
    /** The row to store (`PermissionExtensionSchema`), or `null` to delete the published row. */
    item: Record<string, unknown> | null;
    /** The version token of the active row the door read (`null`: none). */
    parentVersion: string | null;
    /** The change note the published version records. */
    note?: string;
    /** The user the history and audit rows record. */
    actor?: string;
}

/** What the write did. */
export interface PermissionSetAdjustmentWriteOutcome {
    published: 'written' | 'deleted';
}

/**
 * The members of the protocol host this body reads. The publish and the
 * delete go through their audited doors' own bodies
 * (`ProtocolHistoryAndPublishFacet.publishMetaItem`,
 * `ProtocolDiffDeleteLoadFacet.deleteMetaItem`, the bodies the facade's
 * methods forward to), so each records its refusal audit as that door does.
 */
export type PermissionSetAdjustmentWriteHost = Pick<ProtocolHost,
    'saveMetaItem' | 'publishMetaItemUnaudited' | 'deleteMetaItemUnaudited' | 'recordMetadataAudit'>;

/** The body of `ObjectStackProtocolImplementation#writePermissionSetAdjustment`; the method's docblock there points here. */
export async function writePermissionSetAdjustment(
    this: PermissionSetAdjustmentWriteHost,
    request: PermissionSetAdjustmentWriteRequest,
): Promise<PermissionSetAdjustmentWriteOutcome> {
    const { name, packageId, item, parentVersion, note, actor } = request;
    const address = { type: PERMISSION_EXTENSION_TYPE, name, packageId, ...(actor !== undefined ? { actor } : {}) };
    if (item === null) {
        const removal = asPermissionSetAdjustmentWrite({
            ...address, state: 'active' as const, ...(parentVersion !== null ? { parentVersion } : {}),
        });
        await ProtocolDiffDeleteLoadFacet.deleteMetaItem(this, removal);
        return { published: 'deleted' };
    }
    const draftWrite = asPermissionSetAdjustmentWrite({ ...address, item, mode: 'draft' as const, parentVersion: null });
    const draft = await this.saveMetaItem(draftWrite) as { version?: unknown } | null | undefined;
    const draftVersion = typeof draft?.version === 'string' ? draft.version : undefined;
    const publication = asPermissionSetAdjustmentWrite({
        ...address, parentVersion, ...(note !== undefined ? { message: note } : {}),
        ...(draftVersion !== undefined ? { draftVersion } : {}),
    });
    try {
        await ProtocolHistoryAndPublishFacet.publishMetaItem(this, publication);
    } catch (err) {
        // The door's own draft does not outlive its failed publish. Discarding
        // a draft is not judged, so this needs no pass.
        try {
            await ProtocolDiffDeleteLoadFacet.deleteMetaItem(this, { ...address, state: 'draft' });
        } catch { /* the publish's failure is the answer */ }
        throw err;
    }
    return { published: 'written' };
}
