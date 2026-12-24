// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, D3.1, D4.7] THE DEFAULT VISIBILITY OF A STORED
 * `object_extension` ROW IS JUDGED ON ITS OWN. The row of an app's paired
 * `.custom` package holds the customer's `sharingModel` beside the fields and
 * arrangement the customer added. The registry judges those as one
 * declaration and refuses it whole, never one field alone (#16319's ruling);
 * the access key is no part of the merged schema (the fold applies it by
 * role, `applyCustomSharingModel`), so it follows its own rule:
 *
 *  - one of the key's three values: registered alone and served, tighter or
 *    wider than the app's as the customer set it;
 *  - any other value, or a registration of the key alone that is refused too:
 *    the pair's unreadable stand-in ({@link serveUnreadableStoredObjectExtension}),
 *    which serves the object `private`;
 *  - no key on the row: no default visibility is registered, and a value an
 *    earlier version of the row left in the registry is withdrawn. The row
 *    leaves a mark all the same ({@link markStoredRowNotRead}): a stored row
 *    that could not be read counts as not read.
 *
 * `registerStoredObjectExtension` (`protocol-class-head.ts`), the one function
 * every stored-row sync registers through, asks this when the registry
 * refuses the row, and still throws the refusal: the boot hydration, the
 * resync and the write-through name the row in their own line, with
 * {@link accessKeyServingPhrase} saying what is served.
 */

import { extensionAccessKeys, isCustomSharingModel } from '@objectstack/spec/data';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import { serveUnreadableStoredObjectExtension, type ObjectExtensionRegistry } from './protocol-object-extension-item.js';

/** What was served for each refusal, for the line that names the row. */
const PHRASES = new WeakMap<object, string>();

/**
 * Register the access key of `extension`, a stored row the registry refused
 * with `refusal`, on its own (module doc). Only a `.custom` package's row sets
 * an object's default visibility; whether that package is the object's pair is
 * the fold's to judge. Never throws: `refusal` stays the caller's to rethrow.
 */
export function serveStoredAccessKey(
    registry: ObjectExtensionRegistry,
    extension: { extend: string } & Record<string, unknown>,
    packageId: string,
    refusal: unknown,
): void {
    if (!isCustomizationPackage(packageId)) return;
    const { extend, sharingModel, basedOn } = extension;
    if (extensionAccessKeys(extension).length === 0) {
        withdrawStoredAccessKey(registry, extend, packageId);
        markStoredRowNotRead(registry, extend, packageId);
        return;
    }
    const where = `Where '${packageId}' is the pair of the app that ships object '${extend}' and the object takes its default visibility from an adjustment, the default visibility`;
    let phrase: string | undefined;
    if (isCustomSharingModel(sharingModel)) {
        try {
            registry.registerObjectExtension?.({
                extend, sharingModel, ...(typeof basedOn === 'string' ? { basedOn } : {}), _accessKeyOnly: true, _provenance: 'org',
            }, packageId);
            phrase = `${where} the row sets stays in force: \`${sharingModel}\` (ADR-0168 D4.7).`;
        } catch {
            // Refused too: the stand-in below serves the object `private`, and the phrase says so.
        }
    }
    if (phrase === undefined) {
        try {
            serveUnreadableStoredObjectExtension(registry, extend, packageId, 'its default visibility cannot be applied');
            phrase = `${where} the row sets cannot be applied, so the object is served \`private\` (owner-only) until the row `
                + 'is corrected, never the app\'s value (ADR-0168 D4.7).';
        } catch (err) {
            phrase = `${where} the row sets is NOT applied either: ${err instanceof Error ? err.message : String(err)}.`;
        }
    }
    if (typeof refusal === 'object' && refusal !== null) PHRASES.set(refusal, phrase);
}

/**
 * Mark the layer of `packageId` on `object` as not read (`_unreadableBody`),
 * for the readers that ask what the object carries (`fieldsBesideApp`,
 * `@objectstack/core`). A contribution that stands for the package already is
 * kept as it is, with the mark on it; with none, the mark stands alone and
 * adds no key to the served object. The next registration of the row, or its
 * withdrawal, takes the mark off.
 */
function markStoredRowNotRead(registry: ObjectExtensionRegistry, object: string, packageId: string): void {
    const standing = registry.getObjectContributors?.(object)
        ?.find((c) => c.ownership === 'extend' && c.packageId === packageId) as { priority?: number; definition?: Record<string, unknown> } | undefined;
    if (standing?.definition?._unreadableBody === true) return;
    const { name: _name, ...kept } = standing?.definition ?? { _provenance: 'org' };
    try {
        registry.registerObjectExtension?.({
            ...kept, extend: object, ...(standing?.priority !== undefined ? { priority: standing.priority } : {}), _unreadableBody: true,
        }, packageId);
    } catch {
        // Refused too: the layer stays as it stands, and the row's own refusal is the caller's to rethrow.
    }
}

/** Withdraw the package's stored-row contribution when it carries an access key the row no longer sets. */
function withdrawStoredAccessKey(registry: ObjectExtensionRegistry, object: string, packageId: string): void {
    const sitting = registry.getObjectContributors?.(object)
        ?.find((c) => c.ownership === 'extend' && c.packageId === packageId)?.definition as { _provenance?: unknown } | undefined;
    if (sitting?._provenance === 'org' && extensionAccessKeys(sitting).length > 0) registry.withdrawObjectExtension?.(object, packageId);
}

/** The sentence saying what is served for the default visibility of the row `refusal` refused, or `undefined` when it sets none. */
export function accessKeyServingPhrase(refusal: unknown): string | undefined {
    return typeof refusal === 'object' && refusal !== null ? PHRASES.get(refusal) : undefined;
}

/** {@link accessKeyServingPhrase}, as the tail of a line that ends in the refusal's own message; empty when there is none. */
export function accessKeyServingSuffix(refusal: unknown): string {
    const phrase = accessKeyServingPhrase(refusal);
    if (phrase === undefined) return '';
    return `${refusal instanceof Error && refusal.message.endsWith('.') ? '' : '.'} ${phrase}`;
}
