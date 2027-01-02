// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48201] The install-local door's side of the shared package records
 * (`package-records.ts`): registering their object, finding the data engine,
 * and bringing this replica's install ledger in step at start, with what each
 * outcome is said as.
 */

import type { PluginContext } from '@objectstack/core';

import type { LocalManifestSource } from './local-manifest-source.js';
import type { LedgerInStep, PackageRecords } from './package-records.js';
import { PACKAGE_RECORD_OBJECT } from './package-records.js';
import { SysPackageRecord } from './sys-package-record.object.js';
import { contributeObjectTranslations } from './translations/contribute.js';

/** The `manifest` services the object is registered on, once each: two plugins may ask. */
const REGISTERED = new WeakSet<object>();

/**
 * Register {@link SysPackageRecord} on this kernel's data engine, so the schema
 * sync, and `os migrate apply`, create its table. A kernel with no `manifest`
 * service has no data engine to keep a record in.
 */
export function registerPackageRecordObject(ctx: PluginContext): void {
    let manifest: { register?(m: unknown): void } | undefined;
    try { manifest = ctx.getService<{ register?(m: unknown): void } | undefined>('manifest'); } catch { return; }
    if (typeof manifest?.register !== 'function' || REGISTERED.has(manifest)) return;
    REGISTERED.add(manifest);
    try {
        manifest.register({
            id: 'com.objectstack.runtime.package-records',
            name: 'Package Records',
            version: '1.0.0',
            type: 'plugin',
            scope: 'system',
            // No `defaultDatasource`: the rows ride the engine's default
            // datasource, the database every replica opens.
            namespace: 'sys',
            objects: [SysPackageRecord],
        });
    } catch {
        // `error`: on a shared database an install or a switch-off is then
        // refused, because the table it is kept in is never created. The
        // registry's own text is not interpolated, as for the copy record.
        const message = `[PackageRecords] the data engine refused to register ${PACKAGE_RECORD_OBJECT}, so its table is not `
            + 'created. On a database server, installing, removing and switching off a package are refused until it is. Check '
            + `the engine's registration log line for ${PACKAGE_RECORD_OBJECT} and restart.`;
        if (typeof ctx.logger?.error === 'function') ctx.logger.error(message);
        else ctx.logger?.warn?.(message);
        return;
    }
    contributeObjectTranslations(ctx);
}

/** This kernel's data engine, or `undefined` when it composes none. */
export function dataEngineOf(ctx: Pick<PluginContext, 'getService'>): unknown {
    for (const name of ['objectql', 'data']) {
        try {
            const engine = ctx.getService<object | undefined>(name);
            if (engine) return engine;
        } catch { /* not registered under this name */ }
    }
    return undefined;
}

const causeText = (cause: unknown): string => (cause instanceof Error ? cause.message || cause.name : String(cause));

const sayTaken = (ctx: PluginContext, { restored, removed }: LedgerInStep): void => {
    if (restored.length > 0) {
        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] read ${restored.length} installed package(s) from the database: ${restored.join(', ')}`,
        );
    }
    if (removed.length > 0) {
        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] removed from this deployment, so this server's own record was deleted: ${removed.join(', ')}`,
        );
    }
};

/**
 * Take the installs the table holds before anything else of the boot reads the
 * ledger. The start phase reports the columns no metadata declares, and an
 * artifact-pinned start refuses over them; both ask the ledger which installed
 * app declares them, so on a new disk every such column would read as
 * orphaned. A table that cannot be read is reported by
 * {@link bringInstallLedgerInStep}, which runs later in the same boot.
 */
export async function takeInstallsFromTable(ctx: PluginContext, records: PackageRecords, ledger: LocalManifestSource): Promise<void> {
    try {
        sayTaken(ctx, await records.bringLedgerInStep(ledger, { store: false }));
    } catch { /* said at kernel:ready, with what then loads */ }
}

/**
 * Bring this replica's ledger in step with the table, and say what changed.
 * When the table cannot be read, the packages this replica's own files record
 * are loaded: `error`, because on a new disk that is none of them.
 */
export async function bringInstallLedgerInStep(
    ctx: PluginContext,
    records: PackageRecords,
    ledger: LocalManifestSource,
): Promise<void> {
    let done: LedgerInStep;
    try {
        done = await records.bringLedgerInStep(ledger);
    } catch (cause) {
        ctx.logger?.error?.(
            `[MarketplaceInstallLocal] the installed packages could not be read from the database (${PACKAGE_RECORD_OBJECT}): `
            + `${causeText(cause)}. This server loads the packages its own files record (${ledger.dir}), which may be fewer or `
            + 'older than what is installed. Make the table readable and restart.',
        );
        return;
    }
    if (done.stored.length > 0) {
        ctx.logger?.info?.(
            `[MarketplaceInstallLocal] stored ${done.stored.length} installed package(s) in the database, where every replica `
            + `reads them: ${done.stored.join(', ')}`,
        );
    }
    sayTaken(ctx, done);
    for (const { packageId, cause } of done.notWritten) {
        ctx.logger?.error?.(
            `[MarketplaceInstallLocal] this server's own record of '${packageId}' could not be brought in step with the database: `
            + `${causeText(cause)}. Until it is, this server alone does not have the package as the database says it is `
            + `installed or removed. Make ${ledger.dir} writable and restart.`,
        );
    }
    for (const { packageId, cause } of done.notStored) {
        ctx.logger?.error?.(
            `[MarketplaceInstallLocal] '${packageId}' is installed on this server only: the database did not take its install `
            + `record (${causeText(cause)}), so the other replicas do not load it and a server with a new disk loses it. `
            + 'The next restart tries again.',
        );
    }
}
