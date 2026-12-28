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
 * holder's, the slotted family's rule (`protocol-history-slots.ts`).
 *
 * [#43919, ADR-0070 D1] No holder at all: the extension was deleted. An
 * extension is always a package's item, so it goes back into the package its
 * version records, the one place it can be stored. While that package cannot
 * take it, the rollback is refused naming the package and the reason
 * ({@link deletedExtensionRollbackRefusal}). A version that records no package
 * answers as before.
 */

import {
    PackageScopedNameRefusedError,
    type PackageScopedResolvableType,
} from '@objectstack/core';
import { ENABLE_PACKAGE, FIND_DISABLED_PACKAGE, hiddenHolderOf, holderPhrase, holdersPhrase } from './protocol-hidden-rows.js';
import type { ProtocolHost } from './protocol-host.js';
import { organizationCustomizationTypeRefusal } from './protocol-organization-customization-package.js';
import type { HistoryVersionOwner } from './sys-metadata-repository.js';

/**
 * The extension types this refusal is asked of, each with the noun its
 * sentence opens with, the remedy it closes with, and what its body holds
 * (the read-only package's remedy names it). Spelled here rather than
 * imported from the item modules, which import from each other.
 */
const EXTENSION_ROLLBACK_SUBJECTS: Readonly<Record<string, { readonly noun: string; readonly remedy: string; readonly holds: string }>> = {
    object_extension: {
        noun: 'Object extension',
        remedy: "To return one package's extension to an earlier version, save the fields and rules it had then as a "
            + "draft of that package's item (naming the package) and publish it.",
        holds: 'fields and rules',
    },
    picklist_extension: {
        noun: 'Picklist extension',
        remedy: "To return one package's values to an earlier version, save those values as a draft of that package's "
            + 'item (naming the package) and publish it.',
        holds: 'values',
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
    host: Pick<ProtocolHost, 'readItemActiveRows'> & Partial<Pick<ProtocolHost, 'engine'>>,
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
    // [ADR-0150 D3] The rollback names no package: a disabled holder is counted, never named.
    const hidden = hiddenHolderOf(host.engine, type, name, holders);
    const message = `${subject.noun} '${name}' cannot be rolled back: ${holders.length} packages each hold a row of it `
        + `(${holdersPhrase(holders, hidden)}), its versions are numbered across all of them, and this type takes no \`package\` selector on `
        + 'history or rollback, so nothing says whose row a version is restored into. Nothing was changed. '
        + subject.remedy;
    throw new PackageScopedNameRefusedError({
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: type as PackageScopedResolvableType,
        name,
        callerPackageId: null,
        candidates: holders.filter((id) => hidden?.(id) === undefined).map((packageId) => ({ kind: 'package' as const, packageId })),
        message,
    });
}

/**
 * [#43919, ADR-0070 D1] Why the package a deleted extension's version records
 * cannot take it back, or `undefined` when it can: it is installed, open to
 * the type, writable and enabled, the conditions of the restore of any other
 * deleted item into its recorded package. Asked by the rollback door for an
 * extension type ({@link EXTENSION_WRITER_RECORDED_TYPES}) no package holds
 * now, before anything is written.
 *
 * Another type's version is then restored into no package; an extension has no
 * such row, so the rollback is refused. Each envelope is the one the write
 * doors answer for that state (`uninstalledNamedBaseRefusal`,
 * `readOnlyBaseCreateError`, the disabled holder's `409`). The sentence is this
 * door's own: theirs say to name another package, and a rollback of these
 * types takes no `package`.
 */
export function deletedExtensionRollbackRefusal(
    host: Pick<ProtocolHost, 'engine' | 'isWritablePackage' | 'uninstalledNamedBaseRefusal'>,
    type: string,
    name: string,
    version: number,
    packageId: string,
): Error | undefined {
    const { noun, holds } = EXTENSION_ROLLBACK_SUBJECTS[type]!;
    // [ADR-0150 D3] Asked of a rollback that names no package only: a disabled
    // package is named neither in the sentence nor as `packageId`.
    const hidden = hiddenHolderOf(host.engine, type, name, [packageId]);
    const refusal = (why: string, remedy: string, code: string, status: number) => Object.assign(
        new Error(
            `${noun} '${name}' cannot be rolled back to version ${version}: that version belongs to `
            + `${holderPhrase(packageId, hidden, `package '${packageId}'`)}${why === '' ? '' : `, which ${why}`}. Nothing was restored. ${remedy}`,
        ),
        { code, status, ...(hidden?.(packageId) === undefined ? { packageId } : {}), docs: 'docs/adr/0070-package-first-authoring.md' },
    );
    const target = { type, name, packageId };
    if (host.uninstalledNamedBaseRefusal(target, { verb: 'rollback' })) {
        return refusal(
            'is not installed in this deployment', 'Install or create that package again, then roll back again.',
            'WRITABLE_PACKAGE_REQUIRED', 422,
        );
    }
    const wrongType = organizationCustomizationTypeRefusal(host.engine, target, 'rollback');
    if (wrongType) return wrongType;
    if (!host.isWritablePackage(packageId)) {
        return refusal(
            'is read-only (provided by code or an installed app)',
            `Save the ${holds} it had then into a writable package instead.`,
            'WRITABLE_PACKAGE_REQUIRED', 422,
        );
    }
    if (host.engine.registry?.isPackageDisabled?.(packageId) === true) {
        return refusal(
            hidden === undefined ? 'is disabled' : '',
            hidden === undefined ? 'Enable the package, then roll back again.'
                : `Enable that package, then roll back again (${FIND_DISABLED_PACKAGE}; ${ENABLE_PACKAGE} enables one).`,
            'RESOURCE_CONFLICT', 409,
        );
    }
    return undefined;
}
