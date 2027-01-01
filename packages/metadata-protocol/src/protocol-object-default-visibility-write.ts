// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, R10] The body of
 * `ObjectStackProtocolImplementation#writeObjectDefaultVisibility`: THE ONE
 * WRITE of an installed app object's default visibility, the `sharingModel`
 * of the object extension row of the app's paired `.custom` package. The
 * Setup door (`PUT /security/object-default-visibility/:object`,
 * `@objectstack/runtime`) calls it after it has judged the value: the object
 * takes one, the value is not the app's, a wider one is confirmed. This
 * method writes the key alone:
 *
 *  - a pending draft of the row, when one exists, with the key set (or taken
 *    off) and every other key as stored, so publishing the draft later does
 *    not undo the change. No draft is published;
 *  - the published row, as stored, with the key set (or taken off); a row
 *    left with nothing but its target is deleted. With no published row, one
 *    holding only the target and the key is created.
 *
 * [ADR-0168 D3] Each write stamps `basedOn`, the app's version the door read,
 * beside the key, and takes it off with the key: advice for the upgrade notice
 * only. It is not content, so a row left with only its target and `basedOn`
 * is deleted. A row whose key and `basedOn` both already hold the request's
 * values is not written.
 *
 * Each write goes through the save or the delete door, so every gate they
 * ask judges it, the history row and the audit row are written, and the
 * write-through serves it at once. They carry the module-private pass the
 * generic doors' judge reads (`protocol-object-default-visibility-judge.ts`),
 * which no request shape and no published type declares: any other write of
 * a changed `sharingModel` is refused there.
 */

import type { CustomSharingModel } from '@objectstack/spec/data';
import type { ProtocolHost } from './protocol-host.js';
import { asObjectDefaultVisibilityWrite } from './protocol-object-default-visibility-judge.js';
import { ProtocolDiffDeleteLoadFacet } from './protocol-diff-delete-load.js';
import { carriedObjectBody } from './protocol-write-face.js';
import { storedPairRowDocument, unreadableStoredBodyReason } from './unreadable-pair-row-body.js';

const OBJECT_EXTENSION_TYPE = 'object_extension';

/** What the Setup door asks to be written. */
export interface ObjectDefaultVisibilityWriteRequest {
    /** The object whose default visibility is set. */
    object: string;
    /** The paired `.custom` package whose extension row holds the value. */
    packageId: string;
    /** The value to store; `null` takes the key off (the app's value applies). */
    sharingModel: CustomSharingModel | null;
    /**
     * The app's version at this write (its package manifest's `version`),
     * stamped as the row's `basedOn` beside a stored value; absent when the
     * app's version cannot be read. Taken off, with the key, for `null`.
     */
    basedOn?: string;
    /** The user the history and audit rows record. */
    actor?: string;
    /**
     * The change note (`SaveMetaItemRequestSchema.message`,
     * `DeleteMetaItemRequestSchema.message`) the history row of each write
     * records: the pending draft's, and the published row's, a create or a
     * deletion included. Every put appends a history row, a draft's too, so no
     * row of a noted change goes without its note.
     */
    message?: string;
}

/** What each lifecycle's row became. */
export interface ObjectDefaultVisibilityWriteOutcome {
    draft: 'written' | 'unchanged' | 'absent';
    published: 'written' | 'deleted' | 'unchanged' | 'absent';
}

type AnyRecord = Record<string, unknown>;

/**
 * The members of the protocol host this body reads. The delete goes through
 * the audited delete door's own body (`ProtocolDiffDeleteLoadFacet.deleteMetaItem`,
 * the body of `deleteMetaItem`), so it records its refusal audit as that door does.
 */
export type ObjectDefaultVisibilityWriteHost = Pick<ProtocolHost,
    'findEnvironmentRows' | 'getMetaItem' | 'readMetaItem' | 'saveMetaItem' | 'deleteMetaItemUnaudited' | 'recordMetadataAudit'>;

/** A stored row of one lifecycle: its body as stored and the version token the save pins. */
interface StoredRow {
    readonly body: AnyRecord;
    readonly version: string | undefined;
    /** The stored body cannot be read: `body` is the target alone, and any write replaces the row. */
    readonly unreadable: boolean;
}

/**
 * `body` with `sharingModel` set to `value` and `basedOn` to the app's version,
 * or both taken off for `null`; every other key as stored.
 */
function withSharingModel(body: AnyRecord, value: string | null, basedOn: string | undefined): AnyRecord {
    const { sharingModel: _previous, basedOn: _previousBase, ...rest } = body;
    if (value === null) return rest;
    return { ...rest, sharingModel: value, ...(basedOn !== undefined ? { basedOn } : {}) };
}

/**
 * Whether `body` already holds the value and the `basedOn` a write of them
 * would leave: for `null`, neither key (a `basedOn` with no value is taken off).
 */
function holds(body: AnyRecord, value: string | null, basedOn: string | undefined): boolean {
    if ((body.sharingModel ?? null) !== value) return false;
    return value === null ? body.basedOn === undefined : (body.basedOn ?? undefined) === basedOn;
}

/**
 * Whether a published body says nothing but its target (its default
 * `priority` aside). `basedOn` is advice, never content: it is listed so the
 * rule cannot count it, although {@link withSharingModel} already takes it
 * off with the key.
 */
function isEmptyExtension(body: AnyRecord): boolean {
    return Object.keys(body).every((key) => key === 'extend' || key === 'priority' || key === 'basedOn' || key.startsWith('_'));
}

/** The body of `ObjectStackProtocolImplementation#writeObjectDefaultVisibility`; the method's docblock there points here. */
export async function writeObjectDefaultVisibility(
    this: ObjectDefaultVisibilityWriteHost,
    request: ObjectDefaultVisibilityWriteRequest,
): Promise<ObjectDefaultVisibilityWriteOutcome> {
    const { object, packageId, sharingModel: value, actor, message } = request;
    const basedOn = typeof request.basedOn === 'string' && request.basedOn !== '' ? request.basedOn : undefined;
    const address = { type: OBJECT_EXTENSION_TYPE, name: object, packageId };
    const rows = (await this.findEnvironmentRows('sys_metadata', {
        where: { type: OBJECT_EXTENSION_TYPE, name: object, package_id: packageId },
        context: { isSystem: true },
    })) ?? [];
    const stored: { active?: StoredRow; draft?: StoredRow } = {};
    for (const state of ['active', 'draft'] as const) {
        const row = rows.find((r: AnyRecord) => r.state === state);
        if (!row) continue;
        // [ADR-0168 D4.7] A row whose body cannot be read (it does not parse,
        // it is not an object, it names no target) is the pair's unreadable
        // difference: this write replaces it with the target and the value, or
        // deletes it for the app's value. Nothing of it is kept, whichever of
        // the three it is: none of it was served, and a key taken over from a
        // body no door judged would be served by a save that names one value.
        const raw = storedPairRowDocument(OBJECT_EXTENSION_TYPE, row) as AnyRecord;
        const unreadable = unreadableStoredBodyReason(raw) !== undefined;
        // The version the save pins, as the item read serves it for this lifecycle.
        // [#44842] The published row's is asked of the store (the authoring read),
        // as `rows` were: the served read names the row it holds, which can be
        // older than the body changed here, and the save would be refused.
        const read = state === 'draft'
            ? await this.getMetaItem({ ...address, state: 'draft' as const })
            : await this.readMetaItem(address);
        const version = (read as { version?: unknown } | undefined)?.version;
        stored[state] = {
            body: unreadable ? { extend: object } : raw,
            version: typeof version === 'string' ? version : undefined,
            unreadable,
        };
    }
    const outcome: ObjectDefaultVisibilityWriteOutcome = { draft: 'absent', published: 'absent' };
    const pinned = (row: StoredRow) => (row.version !== undefined ? { parentVersion: row.version } : {});
    // The note goes on the history row of every write below: the draft's, the
    // published row's, a create's and a deletion's.
    const noted = message !== undefined ? { message } : {};

    // The pending draft first: if the published write is refused after it,
    // the draft already holds the administrator's value, never the old one.
    if (stored.draft) {
        outcome.draft = 'unchanged';
        if (stored.draft.unreadable || !holds(stored.draft.body, value, basedOn)) {
            // `force`: the draft is carried over as its author left it. A live
            // field it lacks is its author's change, made when it was stored;
            // this write changes the one key and drops no field. A unique rule
            // it declares is its author's too, here and in the published row.
            const draftWrite = asObjectDefaultVisibilityWrite({
                ...address, mode: 'draft' as const, actor, item: withSharingModel(stored.draft.body, value, basedOn), force: true, ...carriedObjectBody(OBJECT_EXTENSION_TYPE), ...pinned(stored.draft), ...noted,
            });
            await this.saveMetaItem(draftWrite);
            outcome.draft = 'written';
        }
    }
    if (stored.active) {
        const next = withSharingModel(stored.active.body, value, basedOn);
        outcome.published = 'unchanged';
        if (isEmptyExtension(next)) {
            await ProtocolDiffDeleteLoadFacet.deleteMetaItem(this, asObjectDefaultVisibilityWrite({ ...address, state: 'active' as const, actor, ...noted }));
            outcome.published = 'deleted';
        } else if (stored.active.unreadable || !holds(stored.active.body, value, basedOn)) {
            const publishedWrite = asObjectDefaultVisibilityWrite({
                ...address, mode: 'publish' as const, actor, item: next, ...carriedObjectBody(OBJECT_EXTENSION_TYPE), ...pinned(stored.active), ...noted,
            });
            await this.saveMetaItem(publishedWrite);
            outcome.published = 'written';
        }
    } else if (value !== null) {
        const createWrite = asObjectDefaultVisibilityWrite({
            ...address, mode: 'publish' as const, actor, item: { extend: object, sharingModel: value, ...(basedOn !== undefined ? { basedOn } : {}) }, parentVersion: null, ...noted,
        });
        await this.saveMetaItem(createWrite);
        outcome.published = 'written';
    }
    return outcome;
}
