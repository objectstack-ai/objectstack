// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The addresses an installed app opens to callers who are not signed in: which
 * ones the install answer names (`openAddresses`) and the ledger entry keeps
 * (`InstalledManifestEntry.openAddresses`).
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
 * ## One list, more kinds later
 *
 * Every element says its `kind`. Endpoints are the one kind today.
 */

import type { PluginContext } from '@objectstack/core';
import type { IMetadataService } from '@objectstack/spec/contracts';
import type { InstalledManifestEntry, LocalManifestSource } from './local-manifest-source.js';

/** One address an installed app opens to callers who are not signed in, as the ledger keeps it. */
export type InstalledOpenAddress = NonNullable<InstalledManifestEntry['openAddresses']>[number];

/** The same address on an install answer; `new` marks one the replaced version had not opened. */
export type AnsweredOpenAddress = InstalledOpenAddress & { new?: true };

/** The slice of the package registry the questions are read from: the record the matcher reads too. */
interface PackageRecords {
    getAllPackages?(): ReadonlyArray<{ manifest?: { id?: string; apis?: unknown } }>;
}

/**
 * The addresses the packages `unit` names open right now, or `undefined` when
 * this composition cannot be asked: no metadata service with a matcher, or no
 * package registry. Ordered by path, then method.
 *
 * @throws whatever the matcher threw: a store that cannot be read is not "none".
 */
async function openAddressesOf(ctx: PluginContext, unit: readonly string[]): Promise<InstalledOpenAddress[] | undefined> {
    let metadata: Partial<IMetadataService> | undefined;
    let registry: PackageRecords | undefined;
    try { metadata = ctx.getService<Partial<IMetadataService>>('metadata'); } catch { /* no metadata service */ }
    try { registry = ctx.getService<{ registry?: PackageRecords }>('objectql')?.registry; } catch { /* no data engine */ }
    if (typeof metadata?.matchEndpoint !== 'function' || typeof registry?.getAllPackages !== 'function') return undefined;

    const found = new Map<string, InstalledOpenAddress>();
    for (const { manifest } of registry.getAllPackages()) {
        const packageId = manifest?.id;
        if (packageId === undefined || !unit.includes(packageId) || !Array.isArray(manifest?.apis)) continue;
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

const keyOf = (address: InstalledOpenAddress): string => `${address.method} ${address.path}`;

/**
 * What an install that is about to write its ledger entry says of the open
 * addresses: `record` goes on the entry, `answer` on the HTTP answer. No key on
 * either when the app opens none.
 *
 * `previous` is the entry this install replaces. Only over one is an address
 * marked `new`, by method and path: on a first install every address is.
 *
 * A matcher that cannot be read names none, and the log says that the list is
 * missing. The boot records it later ({@link recordOpenAddresses}).
 */
export async function openAddressesAtInstall(
    ctx: PluginContext,
    manifestId: string,
    unit: readonly string[],
    previous: Pick<InstalledManifestEntry, 'openAddresses'> | null | undefined,
): Promise<{ record: Pick<InstalledManifestEntry, 'openAddresses'>; answer: { openAddresses?: AnsweredOpenAddress[] } }> {
    let open: InstalledOpenAddress[] | undefined;
    try {
        open = await openAddressesOf(ctx, unit);
    } catch (err: any) {
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] ${manifestId}: which of its addresses need no sign-in could not be read, so the `
            + `install answer lists none, and it may open some. GET /api/v1/openapi.json lists what is served. Cause: ${err?.message ?? err}`,
        );
    }
    if (!open?.length) return { record: {}, answer: {} };
    const before = previous ? new Set((previous.openAddresses ?? []).map(keyOf)) : undefined;
    return {
        record: { openAddresses: open },
        answer: { openAddresses: open.map((address) => (before && !before.has(keyOf(address)) ? { ...address, new: true } : address)) },
    };
}

/**
 * Bring the kept list of every package this boot loaded in step with what is
 * served now. An install before this list existed kept none, and neither did
 * one the running server could not load, so a boot is where those addresses
 * open. Each address it adds is named in the log. An entry whose list still
 * holds is not written.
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
            if (!open || JSON.stringify(open) === JSON.stringify(kept)) continue;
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
