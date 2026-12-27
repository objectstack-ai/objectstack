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
 *  - a row to store: saved `active` in one write carrying the note and the
 *    actor (`SaveMetaItemRequestSchema.message`), pinned to the active row it
 *    replaces (`parentVersion`; `null`: none may exist), so one change leaves
 *    one history version and it carries both. Refused, nothing is written;
 *  - no row (`item: null`): the published row is deleted, pinned to the row
 *    the door read, and the deletion's history row carries the note too.
 *
 * Each write goes through the save or delete door, so every gate they ask
 * judges it (`positionExtensionItemRefusal` among them), the history
 * row and the audit row are written, and the write-through serves it at once.
 * They carry the module-private pass the generic doors' judge reads
 * (`protocol-position-adjustment-judge.ts`): any other write of a changed row
 * is refused there.
 *
 * A write, the deletion included, answers `advisories` when it has something to
 * report: the approval flows of any package the change breaks
 * (`adjustment-advisories.ts`). They refuse nothing.
 */

import { withAdjustmentAdvisories, type AdjustmentAdvisories, type AdjustmentAdvisoryHost } from './adjustment-advisories.js';
import type { ProtocolHost } from './protocol-host.js';
import { asPositionAdjustmentWrite } from './protocol-position-adjustment-judge.js';
import { ProtocolDiffDeleteLoadFacet } from './protocol-diff-delete-load.js';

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
    /** The change note the history row of the write records, a deletion's included. */
    note?: string;
    /** The user the history and audit rows record. */
    actor?: string;
    /**
     * The caller's language ladder (request locale, then workspace locale), so
     * a finding carries its `userMessage` in it. Absent: `en`.
     */
    userTextLocales?: readonly string[];
}

/** What the write did. */
export interface PositionAdjustmentWriteOutcome extends AdjustmentAdvisories {
    published: 'written' | 'deleted';
}

/** The members of the protocol host this body reads (as the permission-set write's). */
export type PositionAdjustmentWriteHost = Pick<ProtocolHost,
    'saveMetaItem' | 'deleteMetaItemUnaudited' | 'recordMetadataAudit'> & AdjustmentAdvisoryHost;

/** The body of `ObjectStackProtocolImplementation#writePositionAdjustment`; the method's docblock there points here. */
export async function writePositionAdjustment(
    this: PositionAdjustmentWriteHost,
    request: PositionAdjustmentWriteRequest,
): Promise<PositionAdjustmentWriteOutcome> {
    const { name, packageId, item, parentVersion, note, actor, userTextLocales } = request;
    const address = { type: POSITION_EXTENSION_TYPE, name, packageId, ...(actor !== undefined ? { actor } : {}) };
    // The note goes on the one history row the write leaves, the deletion's
    // included (restoring every cell removes the row).
    const noted = note !== undefined ? { message: note } : {};
    const written = { type: POSITION_EXTENSION_TYPE, name, ...(userTextLocales !== undefined ? { userTextLocales } : {}) } as const;
    if (item === null) {
        const removal = asPositionAdjustmentWrite({
            ...address, state: 'active' as const, ...(parentVersion !== null ? { parentVersion } : {}), ...noted,
        });
        const said = await withAdjustmentAdvisories(this, written, () => ProtocolDiffDeleteLoadFacet.deleteMetaItem(this, removal));
        return { published: 'deleted', ...said };
    }
    // One active save: the row and its history version, with the actor and
    // the note, in one write, judged by every gate the save asks. Pinned to
    // the active row the door read (`null`: none may exist).
    // A named request: the registry-question census (`REGISTRY_QUESTION_PRODUCERS`)
    // counts a save whose argument is a request literal or variable.
    const write = asPositionAdjustmentWrite({ ...address, item, mode: 'publish' as const, parentVersion, ...noted });
    const said = await withAdjustmentAdvisories(this, written, () => this.saveMetaItem(write));
    return { published: 'written', ...said };
}
