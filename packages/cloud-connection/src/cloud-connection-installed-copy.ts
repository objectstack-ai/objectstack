// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39881] The installed-state probe's second reading: an unmanaged copy.
 *
 * ## Why
 *
 * `GET /api/v1/cloud-connection/installation` answers the marketplace
 * listing's "is this package installed here?" from the control plane's
 * installation row. An unmanaged copy (ADR-0131 D6) writes no such row: it is
 * the environment's own base under another id (`<manifest id>-copy` by
 * default), and only the install-local door that made it records which package
 * it came from ({@link HeldUnmanagedCopy}). So a listing whose package the
 * environment holds as a copy read "not installed", offered the install picker,
 * and the install it offered could only be refused (`Package '…-copy' already
 * exists`).
 *
 * ## The answer
 *
 * When the control plane holds no installation of the package (or cannot be
 * asked), the probe asks the environment's own install-local door for a copy
 * of it and, when one is held, answers
 * `{ installed: true, installMode: 'unmanaged', copy: { packageId, version? } }`:
 * `copy.packageId` is the copy's base (where its app lives), `copy.version`
 * the version it was copied from. A managed installation answers first and as
 * before, with no `installMode` and no `copy`.
 *
 * The copy is read by the package's MANIFEST id, which is what the copy
 * record keeps; the listing's route id can be the marketplace record id, so
 * the Console sends the manifest id beside it as `manifest_id`, and the probe
 * falls back to `package_id` when none is sent.
 */

import { INSTALL_LOCAL_DOOR_SERVICE, type HeldUnmanagedCopy, type InstallLocalDoor } from './install-local-door-service.js';

/** The probe's answer for a package the environment holds as an unmanaged copy. */
export interface InstalledCopyAnswer {
    installed: true;
    installMode: 'unmanaged';
    copy: { packageId: string; version?: string };
}

/** The slice of the plugin context the read uses (structural, as the plugin's own context is). */
interface ProbeContext {
    getService<T = any>(name: string): T;
    logger?: { warn?(message: string): unknown };
}

/** The slice of the environment kernel manager the read uses: the env's kernel and its services. */
interface EnvironmentKernelLike {
    getServiceAsync?<T>(name: string): Promise<T>;
    getService?<T>(name: string): T;
}

/**
 * The unmanaged copy of `sourcePackageId` held by `environmentId`, or `null`.
 * The door is the environment's own: its kernel's (`kernel-manager`),
 * multi-tenant; the host's, single-environment. No door, a door from before
 * the read, or a read that fails is `null`, logged at `warn` when it failed:
 * the probe never fails the page over it.
 */
export async function readHeldUnmanagedCopy(
    ctx: ProbeContext,
    opts: { singleEnvironment: boolean; environmentId: string; sourcePackageId: string },
): Promise<HeldUnmanagedCopy | null> {
    if (!opts.sourcePackageId) return null;
    let door: InstallLocalDoor | undefined;
    if (opts.singleEnvironment) {
        try { door = ctx.getService<InstallLocalDoor>(INSTALL_LOCAL_DOOR_SERVICE); } catch { return null; }
    } else {
        let kernel: EnvironmentKernelLike | undefined;
        try {
            kernel = await ctx.getService<{ getOrCreate?(id: string): Promise<EnvironmentKernelLike | undefined> }>('kernel-manager')
                ?.getOrCreate?.(opts.environmentId);
        } catch { return null; /* no environment kernel */ }
        try { door = await kernel?.getServiceAsync?.<InstallLocalDoor>(INSTALL_LOCAL_DOOR_SERVICE); } catch { /* not registered */ }
        if (!door) { try { door = kernel?.getService?.<InstallLocalDoor>(INSTALL_LOCAL_DOOR_SERVICE); } catch { /* not registered */ } }
    }
    if (typeof door?.heldUnmanagedCopyOf !== 'function') return null;
    try {
        return (await door.heldUnmanagedCopyOf(opts.sourcePackageId)) ?? null;
    } catch (err: any) {
        ctx.logger?.warn?.(`[CloudConnectionPlugin] unmanaged-copy read for '${opts.sourcePackageId}' failed: ${String(err?.message ?? err)}`);
        return null;
    }
}

/** The probe's `data` for a held copy. */
export function installedCopyAnswer(copy: HeldUnmanagedCopy): InstalledCopyAnswer {
    return {
        installed: true,
        installMode: 'unmanaged',
        copy: {
            packageId: copy.baseId,
            ...(copy.sourceVersion ? { version: copy.sourceVersion } : {}),
        },
    };
}
