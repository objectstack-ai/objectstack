// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] THE GENERIC DOORS DO NOT WRITE AN APP PERMISSION SET'S
 * ADJUSTMENT. A customer's adjustment of an installed app's permission set is
 * the `permission_extension` row of the app's paired `.custom` package, named
 * by the set. It is written only through the Setup door
 * (`PUT /security/permission-sets/:name/adjustment`), which refuses a cell the
 * set's audience may not hold (the floor), asks for confirmation of a
 * widening, and stores only the cells that differ from the app's set. Its
 * write is the protocol's `writePermissionSetAdjustment`
 * (`protocol-permission-set-adjustment-write.ts`).
 *
 * Every other door that writes or removes a `permission_extension` row refuses
 * a body that differs from the published row of the same package, and points
 * to Setup:
 *
 *  - the save, draft and publish alike (`protocol-save.ts`): a draft is
 *    compared with the published row, never with the stored draft;
 *  - the draft promotion (`promoteDraftForPublish`,
 *    `protocol-history-and-publish.ts`), the item publish and the package
 *    publish alike;
 *  - the restore of a version, rollback and revert alike
 *    (`restoredBodyWriter`, `protocol-authoring-gate.ts`);
 *  - the delete of the published row (`protocol-diff-delete-load.ts`);
 *    discarding a draft is not judged, so a draft stored before this rule can
 *    still be cleared;
 *  - the revert of a package commit that created the row, `revertCommit` and
 *    `rollbackToPackageCommit` alike (the removal limb in
 *    `protocol-package-commits.ts`): the item goes into `failed[]` with this
 *    sentence, the row stays, and the revert answers `success: false`.
 *
 * The question is whether the row changes, never whether it widens: a save
 * replaces the row whole, so any change, a narrowing included, would skip the
 * floor and the change record the Setup door keeps. A body equal to the
 * published row (envelope keys aside) writes nothing new and passes, as does
 * a draft equal to it: a stored-row migration or a buffer saved unchanged is
 * not an adjustment.
 *
 * ## The pass
 *
 * The Setup door's own writes go through these doors too, so they carry a
 * pass: the request object is held in a module-private `WeakSet`
 * ({@link asPermissionSetAdjustmentWrite}), asked by identity
 * ({@link isPermissionSetAdjustmentWrite}). It is no member of any request
 * shape, so no transport can send it and no published type declares it;
 * `index.ts` exports none of these functions. A door reads it as the request
 * enters, before any step copies the request; a door that hands its body a
 * copy carries the pass onto that copy ({@link withPermissionSetAdjustmentPass}).
 *
 * The uninstall of the pair itself carries the same pass on its item delete
 * of the pair's own row (`withPairUninstallPass`,
 * `protocol-package-uninstall.ts`; ADR-0168 R8): deleting the pair removes
 * the adjustment with it. No other package's uninstall carries it.
 */

import type { ProtocolHost } from './protocol-host.js';
import { storedPairRowDocument } from './unreadable-pair-row-body.js';
import { withoutProtectionEnvelope } from './protocol-object-extension-item.js';

const PERMISSION_EXTENSION_TYPE = 'permission_extension';

/**
 * What a read of a `permission_extension` row says beside `editable: false`
 * and `deletable: false` (`servedLockState`, `protocol-lock-state.ts`): the
 * doors refuse every change of the row but the Setup door's, so the read
 * reports that, and Studio draws the row read-only with this reason.
 */
export const PERMISSION_SET_ADJUSTMENT_LOCK_REASON = 'This is the adjustment of an app\'s permission set. Only Setup → '
    + 'Permission sets changes it, so it is read-only here.';

/** Whether the generic doors refuse every change of `type`'s rows but the Setup door's. */
export function isSetupOnlyPermissionSetAdjustmentType(type: string): boolean {
    return type === PERMISSION_EXTENSION_TYPE;
}

/** The door a body is judged at; each names its act and its remedy in the sentence. */
export type PermissionSetAdjustmentDoor = 'save' | 'draft' | 'promote' | 'restore' | 'delete' | 'revert';

/** The Setup door's requests: held by identity, read by nothing outside this module. */
const SETUP_DOOR_WRITES = new WeakSet<object>();

/** Mark `request` as the Setup door's own write; returns it. */
export function asPermissionSetAdjustmentWrite<T extends object>(request: T): T {
    SETUP_DOOR_WRITES.add(request);
    return request;
}

/** Whether `request` is one the Setup door's write marked. */
export function isPermissionSetAdjustmentWrite(request: unknown): boolean {
    return typeof request === 'object' && request !== null && SETUP_DOOR_WRITES.has(request);
}

/** `copy`, marked when `original` is: a door that hands its body a copy of the request keeps the pass. */
export function withPermissionSetAdjustmentPass<T extends object>(original: unknown, copy: T): T {
    return isPermissionSetAdjustmentWrite(original) ? asPermissionSetAdjustmentWrite(copy) : copy;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON with every object's keys sorted: two spellings of the same row compare equal. */
function canonicalJson(value: unknown): string {
    const sort = (v: unknown): unknown => Array.isArray(v)
        ? v.map(sort)
        : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
    return JSON.stringify(sort(value) ?? null);
}

/**
 * The row a body says, comparable: `undefined` when there is no row (no
 * body); otherwise the body without the envelope a read or a loader stamps
 * (the ADR-0010 keys, every `_` key) and without the registry's `name` stamp
 * (a `name` equal to `extend`).
 */
function rowOf(body: unknown): string | undefined {
    if (!isRecord(body)) return undefined;
    const peeled = withoutProtectionEnvelope(body) as Record<string, unknown>;
    const kept = Object.fromEntries(Object.entries(peeled).filter(([key, value]) =>
        !key.startsWith('_') && !(key === 'name' && value === peeled.extend)));
    return canonicalJson(kept);
}

/** Whether `next` (`undefined`: the row removed) changes the row `stored` holds (`undefined`: none). */
export function permissionSetAdjustmentChanges(next: unknown, stored: unknown): boolean {
    return rowOf(next) !== rowOf(stored);
}

const ACT: Readonly<Record<PermissionSetAdjustmentDoor, string>> = Object.freeze({
    save: 'this save would change it',
    draft: 'this draft, once published, would change it',
    promote: 'publishing this draft would change it',
    restore: 'restoring this version would change it',
    delete: 'deleting this row would remove it',
    revert: 'reverting this commit would remove it',
});

function remedy(door: PermissionSetAdjustmentDoor): string {
    switch (door) {
        case 'restore':
            return 'Make the change in Setup instead; it keeps its own record of every change.';
        case 'delete':
        case 'revert':
            return 'To return the set to the app\'s own, restore its cells in Setup.';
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
export function permissionSetAdjustmentDoorRefusalError(
    door: PermissionSetAdjustmentDoor,
    name: string,
    packageId: string,
): Error & { code: 'VALIDATION_ERROR'; status: 400 } {
    const message = `Permission extension '${name}' in package '${packageId}' is the adjustment of the app's permission set `
        + `'${name}', and ${ACT[door]}. Nothing was written. Only Setup → Permission sets adjusts an app's set: it refuses `
        + 'what the set\'s audience may not hold, asks you to confirm a widening and records the change. '
        + remedy(door);
    const err = new Error(message) as Error & { code: 'VALIDATION_ERROR'; status: 400 };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    return err;
}

/**
 * The refusal of a generic door's `permission_extension` body (`next`; for the
 * delete door, `undefined`: the row is removed) that differs from the
 * published row of `binding`, or `undefined`. Not asked of any other type, of
 * a body bound to no package (the item's own judge refuses that), or of the
 * Setup door's marked write (`pass`). The published row is read with the
 * item's other active rows; a failed read propagates.
 */
export async function permissionSetAdjustmentDoorRefusal(
    host: Pick<ProtocolHost, 'readItemActiveRows'>,
    subject: {
        type: string;
        name: string;
        binding: string | null | undefined;
        next: unknown;
        door: PermissionSetAdjustmentDoor;
        pass: boolean;
    },
): Promise<Error | undefined> {
    const { type, name, binding, next, door, pass } = subject;
    if (type !== PERMISSION_EXTENSION_TYPE || pass || typeof binding !== 'string' || binding === '') return undefined;
    const published = (await host.readItemActiveRows(type, name)).find((row) => row.package_id === binding);
    return permissionSetAdjustmentChanges(next, published ? storedPairRowDocument(type, published) : undefined)
        ? permissionSetAdjustmentDoorRefusalError(door, name, binding)
        : undefined;
}
