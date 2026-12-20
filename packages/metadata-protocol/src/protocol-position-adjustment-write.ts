// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] The body of
 * `ObjectStackProtocolImplementation#writePositionAdjustment`: THE ONE WRITE
 * of a customer's adjustment of an installed app's position, the
 * `position_extension` row of the app's paired `.custom` package. The Setup
 * door (`PUT /security/positions/:name/adjustment`, `@objectstack/runtime`)
 * calls it after it has judged the request: the position an installed app
 * declares, the row's shape, no pending draft of the row, the stored row read
 * back as the one the request was made against. This method writes what the
 * door decided, as `writePermissionSetAdjustment` does for a permission set
 * (`protocol-permission-set-adjustment-write.ts`):
 *
 *  - a row to store: saved as a draft of the pair (`parentVersion: null`, so
 *    a draft stored meanwhile answers `409`), then published with the note
 *    and the actor, pinned to the draft it wrote and to the active row it
 *    replaces (`parentVersion`). A publish that fails discards the draft it
 *    wrote, and its failure is the answer;
 *  - no row (`item: null`): the published row is deleted, pinned to the row
 *    the door read.
 *
 * Each write goes through the save, publish or delete door, so every gate
 * they ask judges it (`positionExtensionItemRefusal` among them), the history
 * row and the audit row are written, and the write-through serves it at once.
 * They carry the module-private pass the generic doors' judge reads
 * (`protocol-position-adjustment-judge.ts`): any other write of a changed row
 * is refused there.
 */

import type { ProtocolHost } from './protocol-host.js';
import { asPositionAdjustmentWrite } from './protocol-position-adjustment-judge.js';
import { ProtocolDiffDeleteLoadFacet } from './protocol-diff-delete-load.js';
import { ProtocolHistoryAndPublishFacet } from './protocol-history-and-publish.js';

const POSITION_EXTENSION_TYPE = 'position_extension';

/** What the Setup door asks to be written. */
export interface PositionAdjustmentWriteRequest {
    /** The position the row adjusts: the row's name. */
    name: string;
    /** The app's paired `.custom` package the row is stored in. */
    packageId: string;
    /** The row to store (`PositionExtensionSchema`), or `null` to delete the published row. */
    item: Record<string, unknown> | null;
    /** The version token of the active row the door read (`null`: none). */
    parentVersion: string | null;
    /** The change note the published version records. */
    note?: string;
    /** The user the history and audit rows record. */
    actor?: string;
}

/** What the write did. */
export interface PositionAdjustmentWriteOutcome {
    published: 'written' | 'deleted';
}

/** The members of the protocol host this body reads (as the permission-set write's). */
export type PositionAdjustmentWriteHost = Pick<ProtocolHost,
    'saveMetaItem' | 'publishMetaItemUnaudited' | 'deleteMetaItemUnaudited' | 'recordMetadataAudit'>;

/** The body of `ObjectStackProtocolImplementation#writePositionAdjustment`; the method's docblock there points here. */
export async function writePositionAdjustment(
    this: PositionAdjustmentWriteHost,
    request: PositionAdjustmentWriteRequest,
): Promise<PositionAdjustmentWriteOutcome> {
    const { name, packageId, item, parentVersion, note, actor } = request;
    const address = { type: POSITION_EXTENSION_TYPE, name, packageId, ...(actor !== undefined ? { actor } : {}) };
    if (item === null) {
        const removal = asPositionAdjustmentWrite({
            ...address, state: 'active' as const, ...(parentVersion !== null ? { parentVersion } : {}),
        });
        await ProtocolDiffDeleteLoadFacet.deleteMetaItem(this, removal);
        return { published: 'deleted' };
    }
    const draftWrite = asPositionAdjustmentWrite({ ...address, item, mode: 'draft' as const, parentVersion: null });
    const draft = await this.saveMetaItem(draftWrite) as { version?: unknown } | null | undefined;
    const draftVersion = typeof draft?.version === 'string' ? draft.version : undefined;
    const publication = asPositionAdjustmentWrite({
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
