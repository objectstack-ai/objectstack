// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] THE GENERIC DOORS DO NOT WRITE AN APP POSITION'S
 * ADJUSTMENT. A customer's adjustment of an installed app's position (the
 * permission sets added to it and the app's own sets left out) is the
 * `position_extension` row of the app's paired `.custom` package, named by
 * the position. It is written only through the Setup door
 * (`PUT /security/positions/:name/adjustment`), the twin of the permission-set
 * adjustment door: its write is the protocol's `writePositionAdjustment`
 * (`protocol-position-adjustment-write.ts`).
 *
 * Every other door that writes or removes a `position_extension` row refuses
 * a body that differs from the published row of the same package, and points
 * to Setup, at the same places and in the same way as an app permission set's
 * adjustment (`protocol-permission-set-adjustment-judge.ts`, whose module doc
 * lists the doors): the save, draft and publish alike; the draft promotion;
 * the restore of a version, rollback and revert; the delete of the published
 * row (discarding a draft is not judged); the revert of a package commit that
 * created the row.
 *
 * The question is whether the row changes, never whether it adds or removes
 * a set: a body equal to the published row (envelope keys aside) writes
 * nothing new and passes.
 *
 * ## The pass
 *
 * The Setup door's own writes go through these doors too, so they carry a
 * pass of their own: the request object held in a module-private `WeakSet`
 * ({@link asPositionAdjustmentWrite}), asked by identity
 * ({@link isPositionAdjustmentWrite}). It is no member of any request shape,
 * and it is not the permission-set door's pass: neither door's write passes
 * the other's judge. `index.ts` exports none of these functions. A door that
 * hands its body a copy of the request carries the pass onto that copy
 * ({@link withPositionAdjustmentPass}).
 *
 * The uninstall of the pair itself carries the same pass on its item delete
 * of the pair's own row (`withPairUninstallPass`,
 * `protocol-package-uninstall.ts`; ADR-0168 R8): deleting the pair removes
 * the adjustment with it. No other package's uninstall carries it.
 */

import type { ProtocolHost } from './protocol-host.js';
import { storedPairRowDocument } from './unreadable-pair-row-body.js';
import { permissionSetAdjustmentChanges } from './protocol-permission-set-adjustment-judge.js';

const POSITION_EXTENSION_TYPE = 'position_extension';

/** Where Setup changes it, as the sentences name it. */
const SETUP_PAGE = 'Setup → Positions';

/**
 * What a read of a `position_extension` row says beside `editable: false` and
 * `deletable: false` (`servedLockState`, `protocol-lock-state.ts`): the doors
 * refuse every change of the row but the Setup door's.
 */
export const POSITION_ADJUSTMENT_LOCK_REASON = 'This is the adjustment of an app\'s position. Only '
    + `${SETUP_PAGE} changes it, so it is read-only here.`;

/** Whether the generic doors refuse every change of `type`'s rows but the Setup position door's. */
export function isSetupOnlyPositionAdjustmentType(type: string): boolean {
    return type === POSITION_EXTENSION_TYPE;
}

/** The door a body is judged at; each names its act and its remedy in the sentence. */
export type PositionAdjustmentDoor = 'save' | 'draft' | 'promote' | 'restore' | 'delete' | 'revert';

/** The Setup door's requests: held by identity, read by nothing outside this module. */
const SETUP_DOOR_WRITES = new WeakSet<object>();

/** Mark `request` as the Setup position door's own write; returns it. */
export function asPositionAdjustmentWrite<T extends object>(request: T): T {
    SETUP_DOOR_WRITES.add(request);
    return request;
}

/** Whether `request` is one the Setup position door's write marked. */
export function isPositionAdjustmentWrite(request: unknown): boolean {
    return typeof request === 'object' && request !== null && SETUP_DOOR_WRITES.has(request);
}

/** `copy`, marked when `original` is: a door that hands its body a copy of the request keeps the pass. */
export function withPositionAdjustmentPass<T extends object>(original: unknown, copy: T): T {
    return isPositionAdjustmentWrite(original) ? asPositionAdjustmentWrite(copy) : copy;
}

/**
 * Whether `next` (`undefined`: the row removed) changes the row `stored`
 * holds (`undefined`: none). The permission-set judge's question, asked of
 * this type's body: the envelope a read or a loader stamps and the registry's
 * `name` stamp (a `name` equal to `extend`) aside, key order aside.
 */
export function positionAdjustmentChanges(next: unknown, stored: unknown): boolean {
    return permissionSetAdjustmentChanges(next, stored);
}

const ACT: Readonly<Record<PositionAdjustmentDoor, string>> = Object.freeze({
    save: 'this save would change it',
    draft: 'this draft, once published, would change it',
    promote: 'publishing this draft would change it',
    restore: 'restoring this version would change it',
    delete: 'deleting this row would remove it',
    revert: 'reverting this commit would remove it',
});

function remedy(door: PositionAdjustmentDoor): string {
    switch (door) {
        case 'restore':
            return 'Make the change in Setup instead; it keeps its own record of every change.';
        case 'delete':
        case 'revert':
            return 'To return the position to the app\'s own sets, restore the app\'s default in Setup.';
        case 'draft':
            return 'Make the change in Setup instead; a pending draft of the row can still be discarded.';
        default:
            return 'Make the change in Setup instead.';
    }
}

/**
 * The refusal, `VALIDATION_ERROR` / 400, the envelope of the item's other
 * refusals. It judges the whole row, so it carries no issue path. The remedy
 * sits inside the first 500 characters.
 */
export function positionAdjustmentDoorRefusalError(
    door: PositionAdjustmentDoor,
    name: string,
    packageId: string,
): Error & { code: 'VALIDATION_ERROR'; status: 400 } {
    const message = `Position extension '${name}' in package '${packageId}' is the adjustment of the app's position `
        + `'${name}', and ${ACT[door]}. Nothing was written. Only ${SETUP_PAGE} adjusts an app's position: it shows `
        + 'who gains or loses access before the change is saved and records the change. '
        + remedy(door);
    const err = new Error(message) as Error & { code: 'VALIDATION_ERROR'; status: 400 };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    return err;
}

/**
 * The refusal of a generic door's `position_extension` body (`next`; for the
 * delete door, `undefined`: the row is removed) that differs from the
 * published row of `binding`, or `undefined`. Not asked of any other type, of
 * a body bound to no package (the item's own judge refuses that), or of the
 * Setup door's marked write (`pass`). The published row is read with the
 * item's other active rows; a failed read propagates.
 */
export async function positionAdjustmentDoorRefusal(
    host: Pick<ProtocolHost, 'readItemActiveRows'>,
    subject: {
        type: string;
        name: string;
        binding: string | null | undefined;
        next: unknown;
        door: PositionAdjustmentDoor;
        pass: boolean;
    },
): Promise<Error | undefined> {
    const { type, name, binding, next, door, pass } = subject;
    if (type !== POSITION_EXTENSION_TYPE || pass || typeof binding !== 'string' || binding === '') return undefined;
    const published = (await host.readItemActiveRows(type, name)).find((row) => row.package_id === binding);
    return positionAdjustmentChanges(next, published ? storedPairRowDocument(type, published) : undefined)
        ? positionAdjustmentDoorRefusalError(door, name, binding)
        : undefined;
}
