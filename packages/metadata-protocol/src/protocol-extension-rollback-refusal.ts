// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39698, #39536 L2 S2] The rollback door's refusal of an extension name two
 * packages hold, asked of both extension item types: `object_extension`
 * (`protocol-object-extension-item.ts`) and its twin `picklist_extension`
 * (`protocol-picklist-extension-item.ts`).
 *
 * Each type's rows are stored one per writing package under the TARGET's name
 * (the object, or the list), so a name can be held by the customer's paired
 * `.custom` and by any other package whose closure reaches the target. Neither
 * type is package-slotted (`PACKAGE_SLOTTED_STORE_TYPES`): the history and
 * rollback doors take no `package` selector for it, and its versions are
 * numbered across every writer's row (`sys_metadata_history`'s unique
 * `(type, name, version)`). So a version number alone does not say whose row
 * it may be restored into, and a bare rollback would write one holder's
 * version into the row the by-name read serves, which may be the other
 * holder's.
 *
 * The ruled remedy is the refusal, not the slot: while more than one package
 * holds an active row of the name, a rollback is refused before anything is
 * read or written, with the envelope the door answers for a two-holder name of
 * a slotted type (`409 RESOURCE_CONFLICT`, `ambiguous-in-environment`), naming
 * every holder and the remedy. The history read is not refused: it answers the
 * name's whole log, every holder's versions interleaved, as it does for one
 * holder.
 *
 * [#40349, ruling 7517889498 A] Each version records its writer: the
 * repository's history snapshot of a row of either type stores the row's
 * package in `sys_metadata_history.package_id` ({@link
 * EXTENSION_WRITER_RECORDED_TYPES}), on the save, the revert and the delete
 * tombstone alike. So once one of two holders' rows is deleted, the rollback
 * of the one remaining row restores only that holder's versions: it is handed
 * the remaining holder as the version's owner (`versionOf`, the slotted
 * family's predicate `isVersionOf`), and a version recorded as another
 * package's answers `404 VERSION_NOT_FOUND` naming that package, with the
 * type's remedy, nothing written. A version recorded before the column was
 * written for these types is attributed to no package and is the sole
 * holder's, the slotted family's rule (`protocol-history-slots.ts`). No holder
 * at all rolls back as before.
 */

import {
    PackageScopedNameRefusedError,
    type PackageScopedResolvableType,
} from '@objectstack/core';
import type { ProtocolHost } from './protocol-host.js';
import type { HistoryVersionOwner } from './sys-metadata-repository.js';

/**
 * The extension types this refusal is asked of, each with the noun its
 * sentence opens with and the remedy it closes with. Spelled here rather than
 * imported from the item modules, which import from each other.
 */
const EXTENSION_ROLLBACK_SUBJECTS: Readonly<Record<string, { readonly noun: string; readonly remedy: string }>> = {
    object_extension: {
        noun: 'Object extension',
        remedy: "To return one package's extension to an earlier version, save the fields and rules it had then as a "
            + "draft of that package's item (naming the package) and publish it.",
    },
    picklist_extension: {
        noun: 'Picklist extension',
        remedy: "To return one package's values to an earlier version, save those values as a draft of that package's "
            + 'item (naming the package) and publish it.',
    },
};

/**
 * [#40349] The extension types whose history snapshots record the writing
 * package (`sys_metadata_history.package_id`): the repository's one column
 * helper (`historySnapshotPackageColumn`) asks this set, so no second place
 * computes the column.
 */
export const EXTENSION_WRITER_RECORDED_TYPES: ReadonlySet<string> = new Set(Object.keys(EXTENSION_ROLLBACK_SUBJECTS));

/**
 * [#40349] Whose versions the rollback of an extension name one package holds
 * may restore: that holder's slot, the name's only one (`sole`), with the
 * sentence the refusal of another package's version closes with.
 */
export interface ExtensionRollbackOwner {
    readonly versionOf: HistoryVersionOwner;
    readonly remedy: string;
}

/**
 * Refuse a rollback of an extension name more than one package holds an
 * active row of. Asked by `rollbackMetaItem` after the `package` selector gate
 * and before the revertability gate, the lock and any read of a version.
 *
 * [#40349] Returns the one holder's {@link ExtensionRollbackOwner} for a name
 * one package holds, which the door hands the restore as `versionOf`;
 * `undefined` for any other type, and for a name no package holds (that
 * rollback answers as before).
 *
 * @throws {PackageScopedNameRefusedError} for a name two or more packages hold.
 */
export async function refuseAmbiguousExtensionRollback(
    host: Pick<ProtocolHost, 'readItemActiveRows'>,
    type: string,
    name: string,
): Promise<ExtensionRollbackOwner | undefined> {
    const subject = Object.prototype.hasOwnProperty.call(EXTENSION_ROLLBACK_SUBJECTS, type)
        ? EXTENSION_ROLLBACK_SUBJECTS[type]
        : undefined;
    if (!subject) return undefined;
    const holders = [...new Set(
        (await host.readItemActiveRows(type, name))
            .map((row) => (row as { package_id?: unknown }).package_id)
            .filter((pkg): pkg is string => typeof pkg === 'string' && pkg !== ''),
    )].sort();
    if (holders.length === 0) return undefined;
    if (holders.length === 1) return { versionOf: { packageId: holders[0]!, sole: true }, remedy: subject.remedy };
    const named = holders.map((pkg) => `'${pkg}'`).join(', ');
    const message = `${subject.noun} '${name}' cannot be rolled back: ${holders.length} packages each hold a row of it `
        + `(${named}), its versions are numbered across all of them, and this type takes no \`package\` selector on `
        + 'history or rollback, so nothing says whose row a version is restored into. Nothing was changed. '
        + subject.remedy;
    throw new PackageScopedNameRefusedError({
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: type as PackageScopedResolvableType,
        name,
        callerPackageId: null,
        candidates: holders.map((packageId) => ({ kind: 'package' as const, packageId })),
        message,
    });
}
