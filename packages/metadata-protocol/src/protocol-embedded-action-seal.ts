// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D4, ruling 6902014292] A save naming no package of an action a
 * package ships only inside its object's `actions`, on that object.
 *
 * An action is keyed by its object and its name. Where a package ships an
 * action on a key, the package's action is the one served and run there, and a
 * row stored with no package on that key is never served
 * ({@link ProtocolHost.declinesStoredRow}). A package ships an action as an
 * item, or inside its own object's `actions`. For an item, the save door
 * already refuses the write (`403 NOT_OVERRIDABLE`, the sealed-item refusal);
 * for an action shipped inside the object no item holds the name, so the save
 * answered `200` and stored a row that nothing serves or runs.
 *
 * Here the save is refused with the code, the status and the opening sentence
 * the item case reads, judged by the same predicate the reads judge the stored
 * row by, so a save is refused exactly when the row it would write is not
 * served. The rest of the sentence says where the package ships it, and what
 * works for such an action: an action of one's own under a new name in a
 * writable package, or the switch. A declared override is
 * not offered: it replaces a package's action item, and this package ships
 * none of the name. [ADR-0150 D3] While the package is disabled, the sentence
 * does not name it, as the save names no package, and does not offer the
 * switch: the action is off already.
 */

import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
import { managedItemSealedSentence, regimeCDeclaredSaveSentence } from './packaged-base-regime.js';
import { hiddenHolderOf, holderPhrase } from './protocol-hidden-rows.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';
import type { ProtocolHost } from './protocol-host.js';

/**
 * The REST door cuts a 4xx message of this many characters or more
 * (`CLIENT_MESSAGE_MAX`, `@objectstack/types` `data-error-classification.ts`).
 * The sentence names the object and its package only where it stays under it;
 * without them it does for an action name of up to 99 characters (an
 * 88-character name is pinned whole at the door).
 */
const REST_MESSAGE_BOUND = 500;

/** The save this refusal judges: its type, its name, the package it names and the body it sends. */
export interface EmbeddedActionSaveRequest {
    readonly type: string;
    readonly name: string;
    readonly packageId?: string | null;
    readonly item?: unknown;
}

/**
 * The refusal of a save naming no package whose action body is bound to an
 * object whose shipped definition carries an action of the name, or
 * `undefined` for every other save. An action a package ships as an item is
 * not judged here: the sealed-item refusal has answered it before.
 */
export function embeddedActionSaveRefusal(
    host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'isArtifactBacked' | 'shippedArtifactsOf'>,
    request: EmbeddedActionSaveRequest,
): (Error & { code: 'NOT_OVERRIDABLE'; status: 403 }) | undefined {
    if (canonicalMetaType(request.type) !== 'action') return undefined;
    if (typeof request.packageId === 'string' && request.packageId !== '') return undefined;
    const body = request.item;
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
    const object = boundObjectOf(body);
    if (object === undefined || host.isArtifactBacked('action', request.name)) return undefined;
    // The row this save writes, as the reads judge it.
    if (!host.declinesStoredRow('action', request.name, { type: 'action', package_id: null, metadata: body })) return undefined;
    // The package whose object carries the action: the artifact the predicate matched, not the first of the name.
    const holder = host.shippedArtifactsOf('object', object).find((artifact) => {
        const actions = (artifact as { actions?: unknown }).actions;
        return Array.isArray(actions) && actions.some((action) => (action as { name?: unknown } | null)?.name === request.name);
    });
    const shipper = (holder as { _packageId?: unknown } | undefined)?._packageId;
    const hidden = typeof shipper === 'string' ? hiddenHolderOf(host.engine, 'action', request.name, [shipper]) : undefined;
    const named = typeof shipper === 'string' && shipper !== '' ? `object '${object}' of ${holderPhrase(shipper, hidden)}` : `object '${object}'`;
    const switchable = typeof shipper !== 'string' || hidden?.(shipper) === undefined;
    // Whole at the REST door: the names where they fit, else the sentence without them.
    const sentences = [named, 'its object']
        .map((where) => regimeCDeclaredSaveSentence('action', request.name,
            `It ships inside ${where}: save your own under a new name in a writable package`, switchable))
        .filter((text): text is string => text !== undefined);
    const sentence = sentences.find((text) => text.length < REST_MESSAGE_BOUND) ?? sentences[sentences.length - 1]
        ?? managedItemSealedSentence('action', request.name, 'save');
    const err = new Error(sentence) as Error & { code: 'NOT_OVERRIDABLE'; status: 403 };
    err.code = 'NOT_OVERRIDABLE';
    err.status = 403;
    return err;
}
