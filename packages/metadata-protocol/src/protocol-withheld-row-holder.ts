// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a disable withholds an item no package's row carries: judged from
 * the registry alone, so the read faces (`protocol-meta-item-face.ts`) and the
 * draft write address (`sys-metadata-repository.ts`, #42826) ask one rule. A
 * leaf module: the repository cannot import the read faces.
 */

import { boundObjectOf } from '@objectstack/metadata/stored-item-package';

/**
 * [#32183] The package holding `(type, name)` when every package that holds
 * it is disabled; `undefined` when none holds it or an enabled one does.
 * Read over every holder (`includeDisabledPackages`). Optional-called, as
 * {@link isItemOfDisabledPackage} is: a registry without the two reads hides
 * nothing more.
 */
export function disabledOnlyHolderOf(registry: any, type: string, name: string): string | undefined {
    if (typeof registry?.packageScopedHoldersOf !== 'function' || typeof registry?.isPackageDisabled !== 'function') {
        return undefined;
    }
    const holders: readonly string[] = registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? [];
    return holders.length > 0 && holders.every((id) => registry.isPackageDisabled(id) === true) ? holders[0] : undefined;
}

/**
 * [#33401, ADR-0150 D4] The package a package-less row (stamped with no
 * package, `''` or the `sys_metadata` sentinel) that the read naming no
 * package reached is withheld with: the holder whose key the row customizes,
 * when every holder of that key is disabled. Seat ruling 6882483833 on
 * #32814: a package-less row whose key (`(type, name)`; `(object, name)` for
 * an `action`) an installed package holds is that holder's overlay, owned
 * over every holder, disabled included (epic ruling 6816940784 on #31699), so
 * with every holder disabled the read answers as if no row were stored. The
 * member is not part of the key: a locale the holder never shipped is still
 * its customization.
 *
 * The key's holders are the registry's one owner rule
 * (`overlayRowBinding`, every holder counted): `null` is the environment's
 * own item (D3 (a), no holder at its key, a same-name action on another
 * object included), served; one holder is withheld when it is disabled; two
 * or more are judged as the name's holders are ({@link disabledOnlyHolderOf}),
 * except for an `action`, whose two or more are judged at its key
 * ({@link actionKeyHoldersOf}).
 * The row itself is untouched, so it is served again on re-enable.
 * `undefined` when the item is not such a row, or the registry cannot bind
 * one (optional-called: such a registry hides nothing more).
 */
export function packagelessRowWithheldHolder(registry: any, type: string, name: string, item: unknown): string | undefined {
    const stamp = (item as { _packageId?: unknown } | null | undefined)?._packageId;
    if (stamp !== undefined && stamp !== null && stamp !== '' && stamp !== 'sys_metadata') return undefined;
    if (typeof registry?.overlayRowBinding !== 'function' || typeof registry?.isPackageDisabled !== 'function') return undefined;
    const holder: unknown = registry.overlayRowBinding(type, name, item, { includeDisabledPackages: true });
    if (holder === null) return undefined;
    if (typeof holder === 'string') return registry.isPackageDisabled(holder) === true ? holder : undefined;
    // [#34258, ADR-0150 D4] An action's key is `(object, name)`: two or more
    // holders at the row's key are judged at that key, never at the name's,
    // so a key whose every holder is disabled withholds the row although an
    // enabled package holds the name on another object, and an enabled
    // holder at the key keeps it served.
    if (type === 'action') {
        const atKey = actionKeyHoldersOf(registry, name, item);
        return atKey.length > 0 && atKey.every((id) => registry.isPackageDisabled(id) === true) ? atKey[0] : undefined;
    }
    return disabledOnlyHolderOf(registry, type, name);
}

/**
 * [#34258, ADR-0150 D4] The packages holding the action `name` at the key of
 * `item` (its object, object-less its own key): every holder of the name, a
 * disabled one included, whose own artifact is bound to `item`'s object, in
 * the registry's holder order. The grain the registry's owner rule
 * (`overlayRowBinding`) binds a package-less action row at.
 */
export function actionKeyHoldersOf(registry: any, name: string, item: unknown): string[] {
    if (typeof registry?.packageScopedHoldersOf !== 'function' || typeof registry?.getArtifactItem !== 'function') return [];
    const object = boundObjectOf(item);
    const every: readonly string[] = registry.packageScopedHoldersOf('action', name, null, { includeDisabledPackages: true }) ?? [];
    return every.filter((id) => {
        const own = registry.getArtifactItem('action', name, id) as { _packageId?: unknown } | undefined;
        return own?._packageId === id && boundObjectOf(own) === object;
    });
}
