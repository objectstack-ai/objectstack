// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sentence the sample-data doors (reseed, purge, count) answer with when
 * the id names no marketplace install and no unmanaged copy this door made.
 *
 * Their status and code stay `404 RESOURCE_NOT_FOUND` either way; what changes
 * is what the sentence says when the id names a package THIS SERVER registered
 * from its own code — a `defineStack()` host's app booted by `os dev` /
 * `os serve`, a plugin's bundled manifest, a platform package (registry
 * `source: 'code'`, `InstalledPackageSourceSchema`). "No marketplace install
 * for …" reads there as "not installed" and points a script or an agent at
 * installing the app over the one already running. Such an app's seed loads
 * when the server starts, and a restart never brings a deleted seed row back
 * (`content/docs/data-modeling/seed-data.mdx`), so the sentence says that, and
 * that starting on an empty database loads it again.
 *
 * Maintainer ruling 7623405135 (letter B on the config-booted reseed card): no
 * reload entry for such an app, and no reload through the shared
 * `seed-replayer`; only the refusal says why and what to do. The console draws
 * no sample-data control for these apps (ruling B on the Packages / Installed
 * Apps decision, record 6216295104, item 1), so only a direct call meets it.
 *
 * The origin is the registry row's own `source`, stamped by the door that
 * registered it — ⛔ never derived from `writable`, `manifest.scope` or the
 * engine's manifest map. A `marketplace` row without a ledger entry (a ledger
 * that lost it) and an `authored` row keep today's sentence: neither was
 * started from the server's configuration.
 */

/** The three sample-data doors that share the no-install lookup. */
export type SampleDataDoor = 'reseed' | 'purge' | 'count';

/** The registry surface this reads: the row's origin, nothing else. */
interface PackageOriginEngine {
    registry?: { getPackage?(id: string): { source?: unknown } | undefined };
}

/** The plugin-context surface this reads: the data engine, by name. */
interface ServiceHost {
    getService<T>(name: string): T;
}

/**
 * True when the running registry holds `manifestId` as a package this
 * server's own code registered (`source: 'code'`). No data engine, or a
 * registry that cannot be asked, answers `false`: the doors then keep the
 * plain "no install" sentence, which is what they said before.
 */
export function isLoadedFromServerConfiguration(ctx: ServiceHost, manifestId: string): boolean {
    try {
        const row = ctx.getService<PackageOriginEngine | undefined>('objectql')?.registry?.getPackage?.(manifestId);
        return row?.source === 'code';
    } catch {
        return false;
    }
}

const WHAT_THE_DOOR_DOES: Record<SampleDataDoor, string> = {
    reseed: 'Reloading sample data',
    purge: 'Clearing sample data',
    count: 'Counting sample data',
};

/**
 * The `404 RESOURCE_NOT_FOUND` error the sample-data doors answer for
 * `manifestId` when it names no install and no copy: today's sentence, or —
 * for a package the server loaded from its own configuration
 * ({@link isLoadedFromServerConfiguration}) — why the door does not apply and
 * what to do instead.
 */
export function noSampleDataInstallError(
    ctx: ServiceHost,
    manifestId: string,
    door: SampleDataDoor,
): { code: 'RESOURCE_NOT_FOUND'; message: string } {
    return {
        code: 'RESOURCE_NOT_FOUND',
        message: noSampleDataInstallMessage(manifestId, door, isLoadedFromServerConfiguration(ctx, manifestId)),
    };
}

/** The sentence alone, given the origin ({@link noSampleDataInstallError}). */
export function noSampleDataInstallMessage(manifestId: string, door: SampleDataDoor, loadedFromConfiguration: boolean): string {
    if (!loadedFromConfiguration) return `No marketplace install for ${manifestId}.`;
    return `${manifestId} is not a marketplace install: this server starts it from its own configuration, `
        + 'and its seed data loads when the server starts. '
        + `${WHAT_THE_DOOR_DOES[door]} applies only to an app installed from the marketplace. `
        + 'To load the seed data again, start the server on an empty database.';
}
