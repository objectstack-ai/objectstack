// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48059] Step 1c-needed-seeds of `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`): a package marks as needed
 * only data of its own objects. A dataset with `sample: false` that names any
 * other object is refused here, in both modes and before any write, by the
 * judge `os build` runs (`foreignNeededSeeds`, `@objectstack/lint`): an
 * artifact of an older build, or of none, arrives unjudged.
 *
 * Each `packages[]` body is judged by its own objects, then the top level by
 * the top level's: a composed artifact that carries a top-level `data` carries
 * every object there as well.
 */

import { artifactPackageId } from '@objectstack/core';
import { foreignNeededSeeds } from '@objectstack/lint/runtime';

type Rec = Record<string, any>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** One dataset the install refuses. */
export interface NeededSeedInstallRefusal {
    /** Where the key sits in the posted artifact. */
    readonly path: string;
    readonly message: string;
    readonly hint: string;
    /** The package the dataset belongs to, on a multi-package artifact only. */
    readonly packageId?: string;
}

/** Every dataset of `artifact`, the CONVERTED artifact, that marks another package's object's rows as needed. */
export function neededSeedInstallRefusals(artifact: Rec): NeededSeedInstallRefusal[] {
    const judge = (value: Rec, at: string, packageId?: string): NeededSeedInstallRefusal[] => {
        const manifest = isRec(value.manifest) ? value.manifest : {};
        const nested = value.data === undefined && manifest.data !== undefined ? 'manifest.' : '';
        return foreignNeededSeeds({ data: value.data ?? manifest.data, objects: value.objects ?? manifest.objects }).map(({ path, message, hint }) => ({
            path: `${at}${nested}${path}`, message, hint,
            ...(packageId !== undefined ? { packageId } : {}),
        }));
    };
    const bodies: unknown[] = Array.isArray(artifact.packages) ? artifact.packages : [];
    const refusals = bodies.flatMap((entry, n) => (isRec(entry) && isRec(entry.manifest)
        ? judge(entry.manifest, `packages[${n}].manifest.`, artifactPackageId(entry.manifest))
        : []));
    return refusals.length > 0 ? refusals : judge(artifact, '');
}

/** The `error` of the door's answer, status 422: the first refusal named, the others counted, or `undefined` for none. */
export function neededSeedInstallRefusalError(manifestId: string, refusals: readonly NeededSeedInstallRefusal[]) {
    const [first] = refusals;
    if (first === undefined) return undefined;
    const more = refusals.length - 1;
    return {
        code: 'VALIDATION_ERROR',
        message: `Package '${manifestId}' cannot be installed: ${first.message}. ${first.hint}`
            + `${more > 0 ? ` (${more} more in \`details.refusals\`.)` : ''} Nothing was installed or written.`,
        details: { refusals },
    };
}
