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
 *  - a row to store: saved `active` in one write carrying the note and the
 *    actor (`SaveMetaItemRequestSchema.message`), pinned to the active row it
 *    replaces (`parentVersion`; `null`: none may exist), so one change leaves
 *    one history version and it carries both. Refused, nothing is written;
 *  - no row (`item: null`): the published row is deleted, pinned to the row
 *    the door read, and the deletion's history row carries the note too.
 *
 * Each write goes through the save or delete door, so every gate they ask
 * judges it (`permissionExtensionItemRefusal` among them), the
 * history row and the audit row are written, and the write-through serves it
 * at once. They carry the module-private pass the generic doors' judge reads
 * (`protocol-permission-set-adjustment-judge.ts`), which no request shape and
 * no published type declares: any other write of a changed row is refused
 * there.
 *
 * The judgement without the write is a member of its own,
 * `ObjectStackProtocolImplementation#judgePermissionSetAdjustment`
 * ({@link judgePermissionSetAdjustment}), never a flag on the write: a caller
 * can tell whether a protocol has it before it asks, and its host names no
 * member that saves or deletes. A row to store is asked of the type's
 * registered authoring gate exactly as the save asks it (same row, same
 * pair, `active`, the caller's locales, skipped on the package author's
 * channel as the save skips it), and its refusal is thrown as the save would
 * throw it. The Setup door asks this before it asks for a confirmation or
 * ensures the app's pair, on a save and a dry run alike, so a refusal the
 * save would answer is answered first and leaves nothing behind (plugin-security's
 * agent-ceiling gate is the type's gate). A grant the row adds on an object
 * nothing defines is refused first, judged and written alike. Deleting the row
 * is never judged: the delete door runs no authoring gate.
 *
 * A write, the deletion included, answers `advisories` when it has something to
 * report: the approval flows of any package the change breaks
 * (`adjustment-advisories.ts`). They refuse nothing. The judgement answers none.
 */

import { customizationBasePackageId } from '@objectstack/spec/kernel';
import { withAdjustmentAdvisories, type AdjustmentAdvisories, type AdjustmentAdvisoryHost } from './adjustment-advisories.js';
import type { ProtocolHost } from './protocol-host.js';
import { asPermissionSetAdjustmentWrite } from './protocol-permission-set-adjustment-judge.js';
import { ProtocolDiffDeleteLoadFacet } from './protocol-diff-delete-load.js';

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
    /** The change note the history row of the write records, a deletion's included. */
    note?: string;
    /** The user the history and audit rows record. */
    actor?: string;
    /**
     * The caller's language ladder (request locale, then workspace locale),
     * handed to the save so a gate's refusal carries its `userMessage` in it
     * (`SaveMetaItemRequestSchema.userTextLocales`). Absent: `en`.
     */
    userTextLocales?: readonly string[];
}

/** What the write did. */
export interface PermissionSetAdjustmentWriteOutcome extends AdjustmentAdvisories {
    published: 'written' | 'deleted';
}

/** The row the Setup door asks to be judged, as the write would store it. A deletion is never judged, so there is no `null` here. */
export interface PermissionSetAdjustmentJudgeRequest
    extends Pick<PermissionSetAdjustmentWriteRequest, 'name' | 'packageId' | 'userTextLocales'> {
    /** The row the write would store (`PermissionExtensionSchema`). */
    item: Record<string, unknown>;
}

/** The members of the protocol host the judgement reads: none of them saves or deletes, so a write in it does not compile. */
export type PermissionSetAdjustmentJudgeHost = Pick<ProtocolHost,
    'runAuthoringGate' | 'authoringChannel' | 'readMetaItem' | 'unknownGrantObjectSaveRefusal'>;

/**
 * The members of the protocol host the write reads. The save is the audited
 * door, and the delete goes through its audited door's own body
 * (`ProtocolDiffDeleteLoadFacet.deleteMetaItem`, the body the facade's
 * method forwards to), so each records its refusal audit as that door does.
 */
export type PermissionSetAdjustmentWriteHost = Pick<ProtocolHost,
    'saveMetaItem' | 'deleteMetaItemUnaudited' | 'recordMetadataAudit' | 'readMetaItem' | 'unknownGrantObjectSaveRefusal'>
    & AdjustmentAdvisoryHost;

/**
 * The objects the stored adjustment row already carries a cell for. The app's
 * set is read without them, and the rule for a grant already held is the same
 * for both: an object that has gone since is not this write's to answer for.
 */
async function storedAdjustmentObjects(
    host: Pick<PermissionSetAdjustmentJudgeHost, 'readMetaItem'>, name: string, packageId: string,
): Promise<string[]> {
    try {
        const stored = (await host.readMetaItem({ type: PERMISSION_EXTENSION_TYPE, name, packageId }))?.item as { objects?: unknown } | undefined;
        return stored?.objects && typeof stored.objects === 'object' ? Object.keys(stored.objects) : [];
    } catch (error) {
        if ((error as { status?: unknown } | null)?.status === 404) return [];
        throw error;
    }
}

/**
 * [#42847] A grant on an object nothing defines, refused as the save of
 * a permission set refuses it. Judged as the app's set, by the app's
 * package: what the set in force already grants on, the app's and the
 * stored adjustment's, is not this write's.
 */
async function refuseUnknownGrantObject(
    host: Pick<PermissionSetAdjustmentJudgeHost, 'readMetaItem' | 'unknownGrantObjectSaveRefusal'>,
    { name, packageId, item }: PermissionSetAdjustmentJudgeRequest,
): Promise<void> {
    const grantRefusal = await host.unknownGrantObjectSaveRefusal(
        'permission', item, name, undefined, undefined, 'save',
        await storedAdjustmentObjects(host, name, packageId), customizationBasePackageId(packageId),
    );
    if (grantRefusal) throw grantRefusal;
}

/**
 * The body of `ObjectStackProtocolImplementation#judgePermissionSetAdjustment`:
 * throws the refusal the write of this row would throw for a grant on an
 * object nothing defines or at the type's authoring gate, and answers nothing
 * when both admit it (module note).
 */
export async function judgePermissionSetAdjustment(
    this: PermissionSetAdjustmentJudgeHost,
    request: PermissionSetAdjustmentJudgeRequest,
): Promise<void> {
    const { name, packageId, item, userTextLocales } = request;
    await refuseUnknownGrantObject(this, request);
    // The gate the save asks (`protocol-save.ts`), on the row the save would store.
    if (this.authoringChannel === 'package-author') return;
    await this.runAuthoringGate({
        type: PERMISSION_EXTENSION_TYPE, name, state: 'active', body: item, packageId,
        ...(userTextLocales !== undefined ? { userTextLocales } : {}),
    });
}

/**
 * `judgeOnly`, the retired spelling of the judgement, is refused, not ignored:
 * the request type no longer declares it, and an untyped caller is told so here.
 */
function refuseRetiredJudgeOnly(request: PermissionSetAdjustmentWriteRequest): void {
    if ((request as { judgeOnly?: unknown }).judgeOnly === undefined) return;
    const err = new Error(
        "writePermissionSetAdjustment no longer takes 'judgeOnly'. Call judgePermissionSetAdjustment({ name, packageId, item }) "
        + "to check a row without writing it, and leave 'judgeOnly' out to write it. Nothing was saved.",
    ) as Error & { code: 'VALIDATION_ERROR'; status: 400 };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    throw err;
}

/** The body of `ObjectStackProtocolImplementation#writePermissionSetAdjustment`; the method's docblock there points here. */
export async function writePermissionSetAdjustment(
    this: PermissionSetAdjustmentWriteHost,
    request: PermissionSetAdjustmentWriteRequest,
): Promise<PermissionSetAdjustmentWriteOutcome> {
    refuseRetiredJudgeOnly(request);
    const { name, packageId, item, parentVersion, note, actor, userTextLocales } = request;
    if (item !== null) await refuseUnknownGrantObject(this, { name, packageId, item });
    const address = { type: PERMISSION_EXTENSION_TYPE, name, packageId, ...(actor !== undefined ? { actor } : {}) };
    // The note goes on the one history row the write leaves, the deletion's
    // included (restoring every cell removes the row).
    const noted = note !== undefined ? { message: note } : {};
    const written = { type: PERMISSION_EXTENSION_TYPE, name, ...(userTextLocales !== undefined ? { userTextLocales } : {}) } as const;
    if (item === null) {
        const removal = asPermissionSetAdjustmentWrite({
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
    const write = asPermissionSetAdjustmentWrite({
        ...address, item, mode: 'publish' as const, parentVersion, ...noted,
        ...(userTextLocales !== undefined ? { userTextLocales: [...userTextLocales] } : {}),
    });
    const said = await withAdjustmentAdvisories(this, written, () => this.saveMetaItem(write));
    return { published: 'written', ...said };
}
