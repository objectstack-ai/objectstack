// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, D5] THE GENERIC DOORS DO NOT MOVE AN OBJECT'S DEFAULT
 * VISIBILITY. The customer's default visibility of an installed app's object
 * is the `sharingModel` of the object extension row of the app's paired
 * `.custom` package. It moves only through the Setup door (Setup → Access
 * overview, `PUT /security/object-default-visibility/:object`), which confirms
 * a wider value, writes the key alone and reconciles the object's sharing
 * rules. Its write is the protocol's `writeObjectDefaultVisibility`
 * (`protocol-object-default-visibility-write.ts`).
 *
 * Every other door that writes or removes an `object_extension` row refuses a
 * body whose `sharingModel` differs from the one the published row of the
 * same package holds:
 *
 *  - the save, draft and publish alike (`protocol-save.ts`): a draft is
 *    compared with the published row, never with the stored draft, so the
 *    first draft has something to be compared with;
 *  - the draft promotion (`promoteDraftForPublish`,
 *    `protocol-history-and-publish.ts`);
 *  - the restore of a version, rollback and revert alike
 *    (`restoredBodyWriter`, `protocol-authoring-gate.ts`); carrying the
 *    current value forward into the restored body is not done here;
 *  - the delete of the published row (`protocol-diff-delete-load.ts`): the
 *    row removed takes its value with it;
 *  - the revert of a package commit that created the row, `revertCommit` and
 *    `rollbackToPackageCommit` alike (the removal limb in
 *    `protocol-package-commits.ts`): the item goes into `failed[]` with this
 *    sentence, the row stays, and the revert answers `success: false`.
 *
 * The question is equality, never width: a save replaces the row whole, so a
 * body that leaves the key out removes it, and a removal can widen as surely
 * as a new value can; a tighter value is refused too, because only the Setup
 * door reconciles the sharing rules after it. A body that carries the
 * published value unchanged passes, which is what Studio sends: it saves the
 * row it read with its own edits on top (the stale buffer is the one case it
 * does not, and the sentence says to reload).
 *
 * ## The pass
 *
 * The Setup door's own writes go through these doors too, so they carry a
 * pass: the request object is held in a module-private `WeakSet`
 * ({@link asObjectDefaultVisibilityWrite}), asked by identity
 * ({@link isObjectDefaultVisibilityWrite}). It is no member of any request
 * shape, so no transport can send it and no published type declares it;
 * `index.ts` does not export either function. The doors read it as the request
 * enters them, before any step makes a copy of the request.
 *
 * The uninstall of the pair itself carries the same pass on its item delete
 * of the pair's own row (`withPairUninstallPass`,
 * `protocol-package-uninstall.ts`; ADR-0168 R8): deleting the pair removes
 * the adjustment with it. No other package's uninstall carries it.
 */

import { isCustomSharingModel, objectDefaultVisibilityUnavailability } from '@objectstack/spec/data';
import type { ProtocolHost } from './protocol-host.js';
import { storedPairRowDocument } from './unreadable-pair-row-body.js';

const OBJECT_EXTENSION_TYPE = 'object_extension';

/** The door a body is judged at; each names its act and its remedy in the sentence. */
export type ObjectDefaultVisibilityDoor = 'save' | 'draft' | 'promote' | 'restore' | 'delete' | 'revert';

/** The Setup door's requests: held by identity, read by nothing outside this module. */
const SETUP_DOOR_WRITES = new WeakSet<object>();

/** Mark `request` as the Setup door's own write; returns it. */
export function asObjectDefaultVisibilityWrite<T extends object>(request: T): T {
    SETUP_DOOR_WRITES.add(request);
    return request;
}

/** Whether `request` is one the Setup door's write marked. */
export function isObjectDefaultVisibilityWrite(request: unknown): boolean {
    return typeof request === 'object' && request !== null && SETUP_DOOR_WRITES.has(request);
}

/** The `sharingModel` a body carries: `undefined` when it carries none (a `null` is none). */
function sharingModelOf(body: unknown): unknown {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
    const value = (body as { sharingModel?: unknown }).sharingModel;
    return value === null ? undefined : value;
}

const sameValue = (a: unknown, b: unknown): boolean =>
    a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b));

/**
 * The change a body makes to the default visibility a stored body holds, or
 * `undefined` when it makes none. Each side is the body's `sharingModel`,
 * `undefined` when absent (the app's value applies).
 */
export function objectDefaultVisibilityChange(next: unknown, stored: unknown): { from: unknown; to: unknown } | undefined {
    const from = sharingModelOf(stored);
    const to = sharingModelOf(next);
    return sameValue(from, to) ? undefined : { from, to };
}

/** The registry members {@link objectDefaultVisibilityAppDefault} reads. */
interface AppDefaultRegistry {
    getObject?(name: string): unknown;
    getObjectOwner?(name: string): { packageId: string | undefined; definition?: unknown } | undefined;
}

/**
 * The app's value of `object`'s default visibility, read as the Setup door
 * reads its `appDefault` (`objectDefaultVisibilityEntry`,
 * `packages/runtime/src/domains/object-default-visibility.ts`): the owner's
 * declaration, else the served object; a declared `controlled_by_parent` or
 * custom value as declared, an unset one `public_read_write` on a platform
 * object, any other `private` (the sharing service's fail-closed reading).
 * `undefined` when the registry names no owning package: the sentence then
 * names the app's default without a value.
 */
export function objectDefaultVisibilityAppDefault(registry: unknown, object: string): string | undefined {
    const reg = registry as AppDefaultRegistry | undefined;
    const owner = typeof reg?.getObjectOwner === 'function' ? reg.getObjectOwner(object) : undefined;
    if (typeof owner?.packageId !== 'string' || owner.packageId === '') return undefined;
    const declared = owner.definition ?? reg?.getObject?.(object);
    const value = typeof declared === 'object' && declared !== null ? (declared as { sharingModel?: unknown }).sharingModel : undefined;
    if (value === 'controlled_by_parent' || isCustomSharingModel(value)) return value;
    if (value == null && objectDefaultVisibilityUnavailability(declared) === 'platform_object') return 'public_read_write';
    return 'private';
}

/** A value as the sentence names it; a missing one is the app's default, named by its value when known. */
export function objectDefaultVisibilityWords(value: unknown, appDefault?: string): string {
    if (value === undefined) return appDefault === undefined ? "the app's default" : `the app's default ('${appDefault}')`;
    return typeof value === 'string' ? `'${value}'` : JSON.stringify(value);
}

const ACT: Readonly<Record<ObjectDefaultVisibilityDoor, string>> = Object.freeze({
    save: 'this save',
    draft: 'this draft, once published,',
    promote: 'publishing this draft',
    restore: 'restoring this version',
    delete: 'deleting this row',
    revert: 'reverting this commit, which removes this row,',
});

function remedy(door: ObjectDefaultVisibilityDoor, from: string): string {
    switch (door) {
        case 'restore':
            return `Restore a version whose \`sharingModel\` is ${from}, or first set that version's value in Setup.`;
        case 'delete':
        case 'revert':
            return 'To return the object to the app\'s default, use Setup; to remove the rest of the row, save it '
                + 'with only `extend` and `sharingModel`.';
        default:
            return `Keep \`sharingModel\` as the published row holds it (${from}); if it was just changed in Setup, `
                + 'reload and edit again.';
    }
}

/**
 * The refusal, `VALIDATION_ERROR` / 400 with the key located in `issues`,
 * the envelope of the extension item's other refusals. The remedy sits inside
 * the first 500 characters.
 */
export function objectDefaultVisibilityChangeRefusal(
    door: ObjectDefaultVisibilityDoor,
    name: string,
    packageId: string,
    change: { from: unknown; to: unknown },
    appDefault?: string,
): Error & { code: 'VALIDATION_ERROR'; status: 400; issues: Array<{ path: string; message: string; code: 'custom' }> } {
    const from = objectDefaultVisibilityWords(change.from, appDefault);
    const message = `Object extension '${name}' in package '${packageId}': ${ACT[door]} would change the object's default `
        + `visibility (\`sharingModel\`) from ${from} to ${objectDefaultVisibilityWords(change.to, appDefault)}. Nothing was written. `
        + 'Only Setup → Access overview changes it: it confirms a wider value, records the change and reconciles the '
        + `sharing rules. ${remedy(door, from)}`;
    const err = new Error(message) as Error & { code: 'VALIDATION_ERROR'; status: 400; issues: Array<{ path: string; message: string; code: 'custom' }> };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    err.issues = [{ path: 'sharingModel', message, code: 'custom' }];
    return err;
}

/**
 * The refusal of a generic door's `object_extension` body (`next`; for the
 * delete door, `undefined`: the row is removed) whose `sharingModel` differs
 * from the published row of `binding`'s, or `undefined`. Not asked of any
 * other type, of a body bound to no package (the extension item's own judge
 * refuses that), or of the Setup door's marked write (`pass`). The published
 * row is read with the item's other active rows; a failed read propagates.
 * The app's value the sentence names is read from the engine's registry
 * ({@link objectDefaultVisibilityAppDefault}).
 */
export async function objectDefaultVisibilityDoorRefusal(
    host: Pick<ProtocolHost, 'readItemActiveRows'> & { readonly engine?: unknown },
    subject: {
        type: string;
        name: string;
        binding: string | null | undefined;
        next: unknown;
        door: ObjectDefaultVisibilityDoor;
        pass: boolean;
    },
): Promise<Error | undefined> {
    const { type, name, binding, next, door, pass } = subject;
    if (type !== OBJECT_EXTENSION_TYPE || pass || typeof binding !== 'string' || binding === '') return undefined;
    const published = (await host.readItemActiveRows(type, name)).find((row) => row.package_id === binding);
    const change = objectDefaultVisibilityChange(next, published ? storedPairRowDocument(type, published) : undefined);
    if (!change) return undefined;
    const appDefault = objectDefaultVisibilityAppDefault((host.engine as { registry?: unknown } | undefined)?.registry, name);
    return objectDefaultVisibilityChangeRefusal(door, name, binding, change, appDefault);
}
