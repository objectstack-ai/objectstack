// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2] Which of the customer's access adjustments an upgrade left as
 * they were, recorded at the upgrade and read back after it.
 *
 * Setup's upgrade notices say "the app changed this, your setting is still in
 * force". After an upgrade only the new version is installed, so nothing left
 * in the system can tell an adjustment the app moved under from one it never
 * touched. The install door is the last reader that holds both versions: the
 * access upgrade check marks each finding the upgrade leaves `unchanged`
 * (`access-upgrade-check.ts`, `@objectstack/plugin-security`), and the door
 * writes the settled ones into the package's ledger entry
 * (`InstalledManifestEntry.accessUpgradeUnchangedAdjustments`), beside the S32
 * record and served through the same service.
 *
 * ## Settled, not merely unchanged
 *
 * A cell 4.1.0 changed and the administrator has not dealt with is unchanged by
 * 4.2.0, and still owed a notice. So an unchanged cell is recorded only when
 * nothing was owed on it before this upgrade: its row was written or kept under
 * the version being replaced (`basedOn`), or the replaced entry had recorded the
 * same cell at the same `basedOn`.
 *
 * ## Never recorded
 *
 * A finding that is not about a value in force: a tightening left on a name the
 * app no longer ships, a row that cannot be read. A row that records no
 * `basedOn`, and an app this door did not upgrade, have no record either.
 * Everything without a record is listed, as before.
 */

import type { InstalledManifestEntry } from './local-manifest-source.js';

/** One settled cell, as the ledger entry records it. */
export type UnchangedAdjustment = NonNullable<InstalledManifestEntry['accessUpgradeUnchangedAdjustments']>[number];

/** The classes about a value in force. */
const IN_FORCE = new Set(['in_force_wider_than_app', 'in_force_narrower_than_app', 'equal_to_app']);

/** The recorded cells of `packageId`, out of an entry whose own id is `ownId`; each names its row, cell and `basedOn`. */
export function unchangedAdjustmentsIn(
    entry: Pick<InstalledManifestEntry, 'accessUpgradeUnchangedAdjustments'> | null | undefined,
    ownId: string,
    packageId: string,
): Array<Omit<UnchangedAdjustment, 'package'>> {
    return (entry?.accessUpgradeUnchangedAdjustments ?? [])
        .filter((a) => (a.package ?? ownId) === packageId)
        .map(({ type, name, cell, basedOn }) => ({ type, name, cell, basedOn }));
}

/**
 * The settled cells of the adjustments step 2c listed, for the new ledger
 * entry; no key when there is none. `previous` is the entry being replaced.
 */
export function unchangedAdjustmentsOf(
    adjustments: ReadonlyArray<Record<string, any>> | null | undefined,
    manifestId: string,
    previous: Pick<InstalledManifestEntry, 'accessUpgradeUnchangedAdjustments'> | null | undefined,
): Pick<InstalledManifestEntry, 'accessUpgradeUnchangedAdjustments'> {
    const settled: UnchangedAdjustment[] = [];
    for (const f of adjustments ?? []) {
        if (f?.unchanged !== true || !IN_FORCE.has(f.class)) continue;
        if (typeof f.type !== 'string' || typeof f.name !== 'string' || typeof f.cell !== 'string') continue;
        if (typeof f.basedOn !== 'string' || f.basedOn === '') continue;
        const packageId = typeof f.package === 'string' ? f.package : manifestId;
        const settledBefore = f.basedOn === f.installedVersion
            || unchangedAdjustmentsIn(previous, manifestId, packageId)
                .some((a) => a.type === f.type && a.name === f.name && a.cell === f.cell && a.basedOn === f.basedOn);
        if (!settledBefore) continue;
        settled.push({
            type: f.type, name: f.name, cell: f.cell, basedOn: f.basedOn,
            ...(packageId !== manifestId ? { package: packageId } : {}),
        });
    }
    return settled.length > 0 ? { accessUpgradeUnchangedAdjustments: settled } : {};
}
