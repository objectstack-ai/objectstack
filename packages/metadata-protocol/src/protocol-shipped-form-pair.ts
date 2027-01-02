// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42852, ADR-0159 D6 rule 7] Where the repair of a stored form that cannot
 * be read saves the form again (`flattenedFormItemRemedy` and
 * `correctedFormSteps`, `protocol-form-reads.ts`): a package that accepts
 * saves, or, where an installed package ships a form of the name, that
 * package's customization pair.
 *
 * The steps were followed through the real save door in
 * `packages/objectql/src/protocol-stored-form-migration.test.ts`.
 */

import type { ProtocolHost } from './protocol-host.js';
import { oldShapeFormShippersOf, overlayPairFixOf } from './protocol-packaged-base-refusal.js';

/**
 * [ADR-0131 D6, ADR-0146 D2] The one package the `form` door takes a
 * form of a name in, where an installed package ships a `form` item of that
 * name: the shipping package's customization pair, by a body that declares
 * the override. The door refuses every other package with `403
 * NOT_OVERRIDABLE` (`refusePackagedBaseOverride`), and the pair too while the
 * body declares nothing.
 *
 * [#47977] The pair is named as well where the package still ships the form in
 * its `views` ({@link inViews}). That seals no `form` name, but a form's object
 * must now be in the closure of the package it is saved into, and a package
 * that declares the shipping one is refused the name (`overrideWriteVerdict`).
 */
export interface ShippedFormPair {
    /** The package that ships the form. */
    readonly base: string;
    /** Its paired `.custom` package. */
    readonly pair: string;
    /** The version of `base` the override declares it was taken from. */
    readonly basedOn: string;
    /** Whether the pair is not installed yet, so that it is created first. */
    readonly missing: boolean;
    /** Whether `base` ships the form in its `views`, and no `form` item of the name is shipped. */
    readonly inViews: boolean;
}

/**
 * The {@link ShippedFormPair} of a form name, by the save door's own readings:
 * whether it seals the name (`isSealedManagedItem`), which packages ship it as
 * an old shape ({@link oldShapeFormShippersOf}), and the pair its refusal sends
 * the write into ({@link overlayPairFixOf}).
 *
 * `undefined` where the text keeps "a package that accepts saves": no package
 * ships a form of the name, several do, or the shipping package has no pair
 * that can be created.
 */
export function shippedFormPairOf(
    host: Pick<ProtocolHost, 'engine' | 'isSealedManagedItem' | 'isWritablePackage' | 'shippedArtifactsOf'>, name: string,
): ShippedFormPair | undefined {
    const inViews = !host.isSealedManagedItem('form', name);
    const [base, ...others] = new Set<unknown>(inViews ? oldShapeFormShippersOf(host, name)
        : host.shippedArtifactsOf('form', name).map((form) => (form as { _packageId?: unknown } | null)?._packageId));
    if (typeof base !== 'string' || base === '' || others.length > 0) return undefined;
    const fix = overlayPairFixOf(host, base);
    if (fix === null || fix.kernelScope !== undefined) return undefined;
    return { base, pair: fix.pair, basedOn: fix.basedOn, missing: fix.pendingPairScope !== undefined, inViews };
}

/** Where a repair saves the form `target`, up to the body it sends. Studio's new form declares no override, so it is no way in where the name is shipped. */
export function formDoorOf(target: string, object: string | undefined, shipped: ShippedFormPair | undefined): string {
    const door = `PUT /api/v1/meta/form/${target}?package=`;
    if (shipped === undefined) {
        return `, in Studio as a new form on ${object !== undefined ? `'${object}'` : 'its object'}, or with ${door}PACKAGE, `
            + 'where PACKAGE is a package that accepts saves and either holds that object or declares the package that does in its `dependencies`, and';
    }
    return ` with ${door}${shipped.pair}, ${shipped.inViews
        ? `the customization package of '${shipped.base}', which still ships a form of this name in its \`views\``
        : `the only package that takes a form of this name, since '${shipped.base}' ships one`}`
        + `${shipped.missing ? ` (create that package first, with POST /api/v1/packages/${shipped.base}/ensure-customization)` : ''}, where`;
}

/** The declaration a form saved into a shipping package's pair carries. */
export const declarationOf = (shipped: ShippedFormPair): string => `\`overrides\` { package: '${shipped.base}', basedOn: '${shipped.basedOn}' }`;
