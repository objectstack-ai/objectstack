// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shipped actions under the declared customizations an environment serves
 * (ADR-0146 D2, ADR-0109 A9 G-a, ADR-0151 D3 rule 3).
 *
 * A declared customization replaces its base's action whole, its `type` and
 * `target` included, and a confirmation the base's action declares is a rule of
 * the base's package that a customization never drops. That confirmation travels
 * with the flow the base's action starts (`flow-start-admission.ts`, rule 2b),
 * so the doors that start a flow by name judge the shipped declaration beside
 * the customization's. For that reading alone: an action is drawn, listed and
 * run by the customization.
 */

import { standaloneActionOwnerKey } from '@objectstack/objectql';

/** What is read of a registry: a package's own actions, and the object as its package shipped it. */
interface ShippedActionSource {
    getPackageOwnActions?(name: string, packageId: string): unknown[];
    getArtifactItem?(type: string, name: string, packageId?: string): unknown;
}

interface DeclarationRow { action: unknown; objectName?: string }

/** The package whose action `action` declares it customizes, or `undefined`. */
const customizedPackageOf = (action: unknown): string | undefined => {
    const base = (action as { overrides?: { package?: unknown } | null } | null | undefined)?.overrides?.package;
    return typeof base === 'string' && base !== '' ? base : undefined;
};

/**
 * `rows`, followed by the shipped action under each declared customization
 * among them, on the customization's own object. `registryOf` is asked only
 * when a row is one, and a throw of it travels: a door that cannot read what it
 * judges by refuses.
 */
export async function withCustomizedActionBases<Row extends DeclarationRow>(
    rows: readonly Row[],
    registryOf: () => unknown,
): Promise<Array<Row | DeclarationRow>> {
    const customized = rows.filter(({ action }) => customizedPackageOf(action) !== undefined);
    if (customized.length === 0) return [...rows];
    const registry = (await registryOf()) as ShippedActionSource | null | undefined;
    const bases: DeclarationRow[] = [];
    for (const { action, objectName } of customized) {
        const packageId = customizedPackageOf(action)!;
        const name = (action as { name?: unknown }).name;
        if (typeof name !== 'string') continue;
        const owner = standaloneActionOwnerKey(objectName === undefined ? action : { objectName });
        const own = (registry?.getPackageOwnActions?.(name, packageId) ?? [])
            .filter((each) => standaloneActionOwnerKey(each) === owner);
        // An action its package wrote inside the object alone is no item of its own.
        const carried = objectName === undefined ? undefined
            : (registry?.getArtifactItem?.('object', objectName, packageId) as { actions?: unknown } | null | undefined)?.actions;
        const inline = (Array.isArray(carried) ? carried : [])
            .filter((each) => each?.name === name && customizedPackageOf(each) === undefined);
        for (const base of [...own, ...inline]) bases.push({ action: base, ...(objectName !== undefined ? { objectName } : {}) });
    }
    return [...rows, ...bases];
}
