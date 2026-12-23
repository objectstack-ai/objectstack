// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The addresses an installed app opens to callers who are not signed in: which
 * ones the install answer names (`openAddresses`), the ledger entry keeps
 * (`InstalledManifestEntry.openAddresses`) and the installed-apps listing serves.
 *
 * ## Asked of the matcher, never judged here
 *
 * The endpoint matcher alone decides what is served: it leaves out an endpoint
 * that fails a check, and gives a contested route to one owner. So each
 * endpoint the registry records for the app's packages is only a question to
 * `IMetadataService.matchEndpoint`, and what is listed is what it answers with:
 * the route belongs to THIS endpoint, and the parsed declaration needs no
 * sign-in. The owner is confirmed by name, as `GET /meta/api` and
 * `GET /openapi.json` confirm it: only packages of one namespace can contest a
 * route, and there an endpoint name has one holder.
 *
 * ## Three answers
 *
 * A list; no key, when the app opens none (or nothing here serves endpoints);
 * and `null`, when the matcher could not be read, as the same answer's
 * `accessAdjustments` says it. The app may then open some, so every surface
 * that draws the list says that it is missing.
 *
 * ## One list, more kinds later
 *
 * Every element says its `kind`. Endpoints are the one kind today.
 */

import type { PluginContext } from '@objectstack/core';
import type { IMetadataService } from '@objectstack/spec/contracts';
import type { InstalledManifestEntry, LocalManifestSource } from './local-manifest-source.js';

/** One address an installed app opens to callers who are not signed in, as the ledger keeps it. */
export type InstalledOpenAddress = NonNullable<InstalledManifestEntry['openAddresses']>[number];

/** What an answer or a record says of an app's open addresses; `null`: they could not be read. */
type Said<Address> = { openAddresses?: Address[] | null };

/** The same address on an install answer; `new` marks one the replaced version had not opened. */
export type AnsweredOpenAddress = InstalledOpenAddress & { new?: true };

/** The slice of the metadata service that is asked: the matcher that decides what is served. */
type EndpointMatcher = Required<Pick<IMetadataService, 'matchEndpoint'>>;

/** The slice of the package registry the questions are read from: the record the matcher reads too. */
interface PackageRecords {
    getAllPackages(): ReadonlyArray<{ manifest?: { id?: string; apis?: unknown } }>;
}

/**
 * The addresses the packages in `packageIds` open to callers who are not signed
 * in, as this runtime serves them right now, ordered by path, then method.
 *
 * For a host that embeds the runtime and installs packages without the
 * install-local ledger: the runtime serves such an address there too, and the
 * host is the one that tells the installer. The install-local answer and the
 * installed-apps listing are read with this same function.
 *
 * - Register the packages first. An endpoint is listed only when the matcher
 *   serves it for the package that declares it, so a package `registry` does
 *   not hold adds nothing, and neither does an endpoint that failed a check or
 *   lost its route to another package.
 * - An empty list means that the packages open none. A store that cannot be
 *   read is not that: the call rejects. Catch it, and tell the installer that
 *   the list could not be read and the packages may open some (the
 *   install-local answer says `openAddresses: null`).
 * - The answer holds until a package is installed, removed, enabled or
 *   disabled. Ask again then: a route can move between packages.
 *
 * @param metadata the `metadata` service. `matchEndpoint` is optional on its
 *   contract: a service without it serves no declared endpoint, so there is
 *   nothing to ask.
 * @param registry the package registry, the data engine's `registry`.
 * @param packageIds the manifest ids to list. For an app made of several
 *   packages, the id of each.
 * @throws whatever the matcher threw.
 */
export async function openAddressesOfPackages(
    metadata: EndpointMatcher,
    registry: PackageRecords,
    packageIds: readonly string[],
): Promise<InstalledOpenAddress[]> {
    const found = new Map<string, InstalledOpenAddress>();
    for (const { manifest } of registry.getAllPackages()) {
        const packageId = manifest?.id;
        if (packageId === undefined || !packageIds.includes(packageId) || !Array.isArray(manifest?.apis)) continue;
        for (const item of manifest.apis as Array<Record<string, unknown> | null>) {
            // The body, for an item that carries its own under `metadata`, as the matcher takes it.
            const { name, method, path } = (item?.metadata ?? item ?? {}) as Record<string, unknown>;
            if (typeof name !== 'string' || typeof method !== 'string' || typeof path !== 'string') continue;
            const endpoint = (await metadata.matchEndpoint({ method, path }))?.endpoint;
            if (endpoint?.name !== name || endpoint.authRequired !== false) continue;
            const address: InstalledOpenAddress = { kind: 'endpoint', method: endpoint.method, path: endpoint.path, name, packageId };
            found.set(keyOf(address), address);
        }
    }
    return [...found.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

/**
 * {@link openAddressesOfPackages}, asked of this kernel's own services, or
 * `undefined` when this composition cannot be asked: no metadata service with a
 * matcher, or no package registry.
 */
async function openAddressesOf(ctx: PluginContext, unit: readonly string[]): Promise<InstalledOpenAddress[] | undefined> {
    let metadata: Partial<EndpointMatcher> | undefined;
    let registry: Partial<PackageRecords> | undefined;
    try { metadata = ctx.getService<Partial<IMetadataService>>('metadata'); } catch { /* no metadata service */ }
    try { registry = ctx.getService<{ registry?: Partial<PackageRecords> }>('objectql')?.registry; } catch { /* no data engine */ }
    if (typeof metadata?.matchEndpoint !== 'function' || typeof registry?.getAllPackages !== 'function') return undefined;
    return openAddressesOfPackages(metadata as EndpointMatcher, registry as PackageRecords, unit);
}

const keyOf = (address: InstalledOpenAddress): string => `${address.method} ${address.path}`;

/**
 * What an install that is about to write its ledger entry says of the open
 * addresses: `record` goes on the entry, `answer` on the HTTP answer. No key on
 * either when the app opens none.
 *
 * `previous` is the entry this install replaces. `new` marks an address, by
 * method and path, that the replaced version had not opened. A first install
 * marks none, and neither does one over a version whose own list could not be
 * read: there is nothing to compare with.
 *
 * A matcher that cannot be read makes both `null`, and the log says why. The
 * listing serves the addresses once they can be read ({@link listOpenAddresses}),
 * and the next boot records them ({@link recordOpenAddresses}).
 */
export async function openAddressesAtInstall(
    ctx: PluginContext,
    manifestId: string,
    unit: readonly string[],
    previous: Pick<InstalledManifestEntry, 'openAddresses'> | null | undefined,
): Promise<{ record: Said<InstalledOpenAddress>; answer: Said<AnsweredOpenAddress> }> {
    let open: InstalledOpenAddress[] | undefined;
    try {
        open = await openAddressesOf(ctx, unit);
    } catch (err: any) {
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] ${manifestId}: which of its addresses need no sign-in could not be read, so the `
            + `install answer says so instead of listing them (openAddresses: null), and it may open some. `
            + `GET /api/v1/marketplace/install-local lists them once they can be read. Cause: ${err?.message ?? err}`,
        );
        return { record: { openAddresses: null }, answer: { openAddresses: null } };
    }
    if (!open?.length) return { record: {}, answer: {} };
    const before = previous && previous.openAddresses !== null ? new Set((previous.openAddresses ?? []).map(keyOf)) : undefined;
    return {
        record: { openAddresses: open },
        answer: { openAddresses: open.map((address) => (before && !before.has(keyOf(address)) ? { ...address, new: true } : address)) },
    };
}

/**
 * What the installed-apps listing says each of `loaded` opens, by manifest id:
 * what is served NOW, because another package's door can move a route between
 * two boots (a module that is switched off gives its own up). One walk of the
 * package records for the whole listing, each question a lookup in the
 * matcher's index. Where that cannot be read or asked, the kept list stands in.
 * An app that opens none is not in the answer.
 */
export async function listOpenAddresses(
    ctx: PluginContext,
    loaded: ReadonlyArray<{ entry: InstalledManifestEntry; unit: readonly string[] }>,
): Promise<Map<string, InstalledOpenAddress[] | null>> {
    let open: InstalledOpenAddress[] | undefined;
    try {
        open = await openAddressesOf(ctx, loaded.flatMap(({ unit }) => unit));
    } catch (err: any) {
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] which addresses the installed apps open to callers who are not signed in could not be `
            + `read, so the installed-apps listing serves the lists their install records keep. Cause: ${err?.message ?? err}`,
        );
    }
    const listed = new Map<string, InstalledOpenAddress[] | null>();
    for (const { entry, unit } of loaded) {
        const addresses = open ? open.filter((address) => unit.includes(address.packageId)) : entry.openAddresses;
        if (addresses === null || addresses?.length) listed.set(entry.manifestId, addresses);
    }
    return listed;
}

/**
 * Bring the kept list of every package this boot loaded in step with what is
 * served now. An install before this list existed kept none, and neither did
 * one the running server could not load, so a boot is where those addresses
 * open. One whose list could not be read at the install gets it here too. Each
 * address it adds is named in the log. An entry whose list still holds is not
 * written.
 */
export async function recordOpenAddresses(
    ctx: PluginContext,
    ledger: Pick<LocalManifestSource, 'write'>,
    loaded: ReadonlyArray<{ entry: InstalledManifestEntry; unit: readonly string[] }>,
): Promise<void> {
    for (const { entry, unit } of loaded) {
        try {
            const open = await openAddressesOf(ctx, unit);
            const kept = entry.openAddresses ?? [];
            if (!open || (entry.openAddresses !== null && JSON.stringify(open) === JSON.stringify(kept))) continue;
            const before = new Set(kept.map(keyOf));
            const added = open.map(keyOf).filter((key) => !before.has(key));
            if (added.length > 0) {
                ctx.logger?.info?.(
                    `[MarketplaceInstallLocal] ${entry.manifestId} opens ${added.length} address(es) to callers who are not `
                    + `signed in: ${added.join(', ')}. Its install record now lists them.`,
                );
            }
            if (open.length > 0) entry.openAddresses = open;
            else delete entry.openAddresses;
            ledger.write(entry);
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] ${entry.manifestId}: its install record could not be brought up to date with the `
                + `addresses it opens to callers who are not signed in; the next restart tries again. Cause: ${err?.message ?? err}`,
            );
        }
    }
}
