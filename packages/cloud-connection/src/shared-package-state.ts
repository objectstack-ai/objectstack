// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48201] Which packages somebody switched off, kept in the shared database
 * (`package-records.ts`) instead of a file under `OS_HOME`: a switch made on
 * one replica is what every replica starts with.
 *
 * It fills the host seam the platform already has for this
 * (`createPackageStateStorePlugin`, `@objectstack/runtime`): the plugin carries
 * the seam's own name, which is what orders it ahead of the boot seed in
 * `AppPlugin.init()`, and registers a store only when the default database is a
 * shared one. On a local database file it registers none, and the file stays
 * the store.
 *
 * ## The file a release before this one wrote
 *
 * A package this replica's file lists, and the table has no switch for, is
 * still off: {@link SharedPackageState.loadDisabledPackageIds} answers it, and
 * the plugin stores it once the table exists, at `kernel:ready` (the boot seed
 * runs before the schema sync). From then on the table decides. The file is
 * not written again.
 *
 * ## A database that is connected too late
 *
 * `AppPlugin.init()` asks which packages are off, so the store has to be there
 * in `init()`. A project that mounts its database as a `DriverPlugin` of its own
 * hands the driver to the engine at start, after that. Its switches stay in the
 * file, and {@link SharedPackageStatePlugin} says so at every start.
 */

import type { Plugin, PluginContext } from '@objectstack/core';
import type { PackageStateStore } from '@objectstack/runtime';

import { dataEngineOf, registerPackageRecordObject } from './marketplace-install-local-package-records.js';
import { PACKAGE_RECORD_OBJECT, PackageRecords, sharedDatabaseDriver } from './package-records.js';

/** {@link PackageStateStore} over the shared package records. The database is one environment's, so the id it is asked with names no other. */
export class SharedPackageState implements PackageStateStore {
    /** Off in this replica's file and not in the table yet. */
    private readonly unstored = new Set<string>();

    /** @param file the store this replica used before: the file under `OS_HOME`. */
    constructor(private readonly records: PackageRecords, private readonly file: Pick<PackageStateStore, 'loadDisabledPackageIds'>) {}

    async loadDisabledPackageIds(environmentId: string | undefined): Promise<string[]> {
        const switches = await this.records.switches();
        for (const packageId of await this.file.loadDisabledPackageIds(environmentId)) {
            if (!switches.has(packageId)) this.unstored.add(packageId);
        }
        return [...[...switches].filter(([, switched]) => switched === 'off').map(([packageId]) => packageId), ...this.unstored];
    }

    async setPackageDisabled(_environmentId: string | undefined, packageId: string, disabled: boolean): Promise<void> {
        // A package nobody switched off needs no record to be on: an install
        // and an uninstall both clear the switch of a package that has none.
        if (!disabled && !this.unstored.has(packageId) && (await this.records.switchOf(packageId)) !== 'off') return;
        await this.records.storeSwitch(packageId, disabled ? 'off' : 'on');
        this.unstored.delete(packageId);
    }

    /** Store what only this replica's file says. Answers the packages stored; throws on the first one refused. */
    async storeFileSwitches(): Promise<string[]> {
        const stored: string[] = [];
        for (const packageId of [...this.unstored]) {
            await this.records.storeSwitch(packageId, 'off');
            this.unstored.delete(packageId);
            stored.push(packageId);
        }
        return stored;
    }
}

/** The plugin a server composes so the switches follow its database; see the module note. */
export class SharedPackageStatePlugin implements Plugin {
    // `PACKAGE_STATE_STORE_PLUGIN_NAME` (`@objectstack/runtime`), as a literal:
    // that package is loaded in `init()`, and the kernel reads the name first.
    readonly name = 'com.objectstack.package-state-store';
    readonly type = 'standard' as const;
    readonly version = '1.0.0';
    /** The engine the records are in, and the plugin that connects its database in `init()`. */
    readonly optionalDependencies = ['com.objectstack.engine.objectql', 'com.objectstack.runtime.default-datasource'];

    private state?: SharedPackageState;

    init = async (ctx: PluginContext): Promise<void> => {
        registerPackageRecordObject(ctx);
        const driver = () => sharedDatabaseDriver(dataEngineOf(ctx));
        if (!driver()) return;
        const { FILE_PACKAGE_STATE_STORE } = await import('@objectstack/runtime');
        this.state = new SharedPackageState(new PackageRecords(driver), FILE_PACKAGE_STATE_STORE);
        ctx.registerService('package-state-store', this.state);
    };

    start = async (ctx: PluginContext): Promise<void> => {
        const state = this.state;
        if (!state) {
            ctx.hook('kernel:ready', async () => {
                if (!sharedDatabaseDriver(dataEngineOf(ctx))) return;
                // A host's own store answers for its switches.
                try { if (ctx.getService('package-state-store')) return; } catch { /* none: the file */ }
                ctx.logger?.warn?.(
                    '[PackageState] the database of this server was connected after the switched-off packages were read, so which '
                    + 'packages are switched off is kept in a file under OS_HOME, on this server only: another replica, or a server '
                    + 'with a new disk, starts with them on. This happens when the project mounts its own database driver plugin. '
                    + 'Set the database with OS_DATABASE_URL instead, or put OS_HOME on a disk every replica shares.',
                );
            });
            return;
        }
        ctx.hook('kernel:ready', async () => {
            try {
                const stored = await state.storeFileSwitches();
                if (stored.length > 0) {
                    ctx.logger?.info?.(
                        `[PackageState] stored ${stored.length} switched-off package(s) in the database, where every replica reads `
                        + `them: ${stored.join(', ')}`,
                    );
                }
            } catch (cause) {
                ctx.logger?.error?.(
                    '[PackageState] packages switched off on this server could not be stored in the database '
                    + `(${PACKAGE_RECORD_OBJECT}): ${cause instanceof Error ? cause.message : String(cause)}. They stay off here, and `
                    + 'another replica, or a server with a new disk, starts with them on. The next restart tries again.',
                );
            }
        });
    };
}
