// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D6] The NEW base of an unmanaged import, claimed for the one copy
 * that writes it.
 *
 * `importUnmanagedPackage` judges "the target id names no installed package"
 * first of its checks, then awaits more of them (the name collisions) before
 * it writes the base. Two copies of one package into one environment at the
 * same moment — two tabs on the install, a double submit — both passed that
 * judgement, both wrote the base (the install primitive is an upsert), and
 * the one whose item then failed rolled back by uninstalling the target id:
 * the base the OTHER copy had just answered success for, rows and tables
 * included.
 *
 * Two halves close it:
 *
 *  - **The claim** ({@link claimUnmanagedImportBase}). Asked at the base
 *    write, in the same turn as the write's own start: the id is refused
 *    `409 RESOURCE_CONFLICT` when the registry holds it OR another unmanaged
 *    copy holds the claim, and otherwise claimed until this copy has settled
 *    — its rollback included. The claim is what makes "nobody holds it" and
 *    "this copy writes it" one step: the registry alone cannot, because the
 *    install primitive's registry write is undone when its `sys_packages`
 *    persist fails, and a rollback's uninstall removes the registry row before
 *    the last of the base's rows — in both windows the registry reads "absent"
 *    while a copy is still working on the id. The claims are kept per
 *    registry, as `PAIR_FLIGHTS` keeps the customization-pair calls
 *    (`protocol-customization-package.ts`), and the serialization is
 *    in-process, as that one is.
 *  - **The ownership token** ({@link UnmanagedImportBaseClaim.ownsBase}). The
 *    registry row this copy's install wrote. A rollback removes the base only
 *    while the registry still serves that row: another door (a managed install
 *    of the same id) re-installs by replacing the row object, and the base is
 *    then not this copy's to remove. Enable, disable and a manifest edit
 *    change the row in place and keep it this copy's.
 */

/** The registry members the claim reads — `getPackage`, and nothing else. */
interface ClaimRegistry {
    getPackage?: (id: string) => unknown;
}

/**
 * The target ids an unmanaged copy is writing, per registry. Keyed weakly by
 * the registry, so a test's throwaway registry takes its entries with it.
 */
const BASE_CLAIMS = new WeakMap<object, Set<string>>();

/** One copy's hold on its NEW base. */
export interface UnmanagedImportBaseClaim {
    /** Record the registry row this copy's install wrote — the ownership token. */
    recordBase(row: unknown): void;
    /**
     * Is the base still this copy's? `false` only when the registry serves a
     * row for the id that is not the one this copy wrote. `true` when no row
     * was recorded or the registry cannot be asked — there is no token to
     * judge by, and the rollback removes the base as it always has.
     */
    ownsBase(): boolean;
    /** Give the id up. Called once this copy has settled, its rollback included. */
    release(): void;
}

/**
 * Claim `targetPackageId` for this copy's base write, or throw the
 * `409 RESOURCE_CONFLICT` the loser of the race answers. Synchronous on
 * purpose: the check and the claim run in one turn, so no other copy can slip
 * between them. A registry the engine does not carry claims nothing and
 * refuses nothing — the import's own "A NEW base" check reads the same
 * registry, and asks nothing of it either.
 */
export function claimUnmanagedImportBase(
    registry: ClaimRegistry | undefined,
    ids: { sourcePackageId: string; targetPackageId: string },
): UnmanagedImportBaseClaim {
    const { sourcePackageId, targetPackageId } = ids;
    if (typeof registry !== 'object' || registry === null) {
        return { recordBase: () => {}, ownsBase: () => true, release: () => {} };
    }
    let claims = BASE_CLAIMS.get(registry);
    if (!claims) {
        claims = new Set();
        BASE_CLAIMS.set(registry, claims);
    }
    if (claims.has(targetPackageId)) {
        throw Object.assign(new Error(
            `Package '${targetPackageId}' is being created by another unmanaged install that is still running. `
            + `An unmanaged install of '${sourcePackageId}' writes into a NEW base, never into one another install `
            + `is writing. Wait for that install to finish, then name another \`targetPackageId\` if it installed `
            + 'the package, or install again if it failed.',
        ), { code: 'RESOURCE_CONFLICT', status: 409, details: { targetPackageId } });
    }
    if (registry.getPackage?.(targetPackageId)) {
        throw Object.assign(new Error(
            `Package '${targetPackageId}' already exists: another install created it while this unmanaged install of `
            + `'${sourcePackageId}' was running. The copy writes into a NEW base, never into an existing one. Name `
            + `another \`targetPackageId\`, or uninstall '${targetPackageId}' first.`,
        ), { code: 'RESOURCE_CONFLICT', status: 409, details: { targetPackageId } });
    }
    claims.add(targetPackageId);
    const held = claims;
    let token: unknown;
    let released = false;
    return {
        recordBase: (row) => { token = row; },
        ownsBase: () => {
            if (token === undefined || typeof registry.getPackage !== 'function') return true;
            const served = registry.getPackage(targetPackageId);
            // Absent: nothing replaced it — what this copy wrote under the id is
            // still its own to remove.
            return served === undefined || served === null || served === token;
        },
        release: () => {
            if (released) return;
            released = true;
            held.delete(targetPackageId);
        },
    };
}
