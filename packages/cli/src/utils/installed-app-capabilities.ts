// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48202] The services a start mounts because an INSTALLED app requires them
 * (ruling 8302147803).
 *
 * `os serve` chooses the services before the kernel stands, and the
 * install-local door registers the installed apps after that. So an app that
 * requires the flow service was installed, listed its flows, and none ever ran
 * until somebody edited the server's own `requires` list. The start now reads
 * the install ledger first and adds what the apps require of
 * `INSTALLED_APP_CAPABILITIES` (`@objectstack/core`), and only of those.
 *
 * ## An installed app never stops a start
 *
 * The services go in as host defaults, never as declared, and each is mounted
 * through {@link refuseUnmetDependencies} and {@link keepStartAlive}: a package
 * that is not there, a class that does not construct, a plugin it depends on
 * that is not mounted, and a throw in its `init()`, its `start()` or a
 * boot-phase hook are all one warning that names the app and the service.
 * What the services bring with them, which is `job` and `queue` under
 * `--preset minimal`, goes the same way ({@link InstalledAppNeeds.bring}).
 * A ledger that cannot be read adds nothing; the door reports it.
 *
 * ## Which apps count
 *
 * Those the next rehydrate loads (`installedAppsRequiring`,
 * `@objectstack/cloud-connection`), without their modules that are switched
 * off: those run nothing, so nothing is started for them. Switched on again, a
 * module gets its services at the next start. A host that keeps what is switched
 * off in a store of its own cannot be asked before its kernel stands, and there
 * every installed app counts.
 *
 * ## Where the installs are
 *
 * In the ledger's files. On a database that several servers share they are
 * records of that database ([#48201], `PackageRecords`), and the files, written
 * later in the boot, are a copy a new disk does not have. So there the start
 * asks the database first, on one short connection
 * (`DefaultDatasourcePlugin.readBeforeStart`) that writes nothing. A database
 * that does not answer in {@link DATABASE_LIMIT_MS} adds no service and is one
 * warning. A project that connects its database with a driver plugin of its own
 * cannot be asked; the files are read, and the install door is told
 * (`databaseNotAsked`) so that it does not promise that a restart is enough.
 *
 * Nothing is read where no door is mounted (a runtime host kernel) and where
 * someone else provides the environment (`OS_CLOUD_MANAGED`), which the ruling
 * left open.
 */

import chalk from 'chalk';
import { INSTALLED_APP_CAPABILITIES, isCloudManaged, providesCapability, resolveServedCapabilities } from '@objectstack/core';
import type { InstalledAppCapabilitiesDeclaration, PackageRecordDriver } from '@objectstack/cloud-connection';
import type { DefaultDatasourcePlugin } from '@objectstack/runtime';
import { operatorFacingErrorText } from '@objectstack/types';

/** One service the installed apps need. */
export interface InstalledAppNeed {
  /** The installed apps that require it. */
  readonly apps: readonly string[];
  /** Say, once for this service, that it could not be loaded. */
  readonly notLoaded: (why: unknown) => void;
}

export interface InstalledAppNeeds extends ReadonlyMap<string, InstalledAppNeed> {
  /**
   * Take in the services the composition adds only because these are there: a
   * failure of one is the same one warning, and no more the end of the start.
   */
  bring(capabilities: readonly string[]): void;
  /** Tell the install door that this server mounts at its next start what an app requires. */
  declare(kernel: { registerService(name: string, service: unknown): void }): Promise<void>;
}

/** The cloud distribution's host kernel, which mounts no install door (`Serve.planMarketplaceWiring`). */
const RUNTIME_HOST = ['com.objectstack.runtime.objectos-environment', 'ObjectOSEnvironmentPlugin'];

const findPlugin = (plugins: readonly unknown[], identities: readonly string[]): unknown =>
  plugins.find((p) => providesCapability([p], identities));

/** The install-local door (`MarketplaceInstallLocalPlugin`, `@objectstack/cloud-connection`). */
export const INSTALL_DOOR_PLUGIN = 'com.objectstack.runtime.marketplace-install-local';

/** The plugin that connects the default database, and can read it before the kernel stands. */
const DEFAULT_DATASOURCE_PLUGIN = 'com.objectstack.runtime.default-datasource';

/** How long a start waits for the database to say what is installed. */
export const DATABASE_LIMIT_MS = 5_000;

type DatabaseReader = Pick<DefaultDatasourcePlugin, 'readBeforeStart'>;

const databaseReaderOf = (plugins: readonly unknown[]): DatabaseReader | undefined => {
  const plugin = findPlugin(plugins, [DEFAULT_DATASOURCE_PLUGIN]) as Partial<DatabaseReader> | undefined;
  return typeof plugin?.readBeforeStart === 'function' ? plugin as DatabaseReader : undefined;
};

/** The directory a host's own install door names. Its installs are there and nowhere else. */
const namedLedgerDir = (plugins: readonly unknown[]): string | undefined => {
  const door = findPlugin(plugins, [INSTALL_DOOR_PLUGIN]) as { hostNamedStorage?: unknown; storageDir?: unknown } | undefined;
  return door?.hostNamedStorage === true && typeof door.storageDir === 'string' ? door.storageDir : undefined;
};

/**
 * What the installed apps of this deployment need, for a start that mounts
 * `plugins`, the one that connects its database included. Never throws.
 */
export async function readInstalledAppNeeds(plugins: readonly unknown[]): Promise<InstalledAppNeeds> {
  const failed = new Set<string>();
  const serves = !isCloudManaged() && !findPlugin(plugins, RUNTIME_HOST);
  const needs = new Map<string, InstalledAppNeed>();
  const add = (capability: string, apps: readonly string[], through: readonly string[] = []) => {
    needs.set(capability, {
      apps,
      notLoaded: (why) => {
        if (failed.has(capability)) return;
        failed.add(capability);
        const required = through.length > 0
          ? `${through.map((token) => `"${token}"`).join(', ')}, which need${through.length > 1 ? '' : 's'} "${capability}". It`
          : `"${capability}", which`;
        console.warn(chalk.yellow(
          `  ⚠ The installed app${apps.length > 1 ? 's' : ''} ${apps.map((id) => `"${id}"`).join(', ')} `
          + `require${apps.length > 1 ? '' : 's'} ${required} could not be loaded: `
          + `${why instanceof Error ? why.message : String(why)}. The server starts without it, and what needs it does not work.`,
        ));
      },
    });
  };
  if (serves) for (const [capability, apps] of await requiredByInstalledApps(plugins)) add(capability, apps);
  return Object.assign(needs, {
    bring: (capabilities: readonly string[]) => {
      const required = [...needs].filter(([capability]) => INSTALLED_APP_CAPABILITIES.includes(capability));
      for (const capability of capabilities) {
        if (needs.has(capability)) continue;
        const through = required.filter(([token]) =>
          resolveServedCapabilities([], { preset: 'minimal', hostDefaults: [token] }).tokens.includes(capability));
        add(capability, [...new Set(through.flatMap(([, need]) => need.apps))], through.map(([token]) => token));
      }
    },
    declare: async (kernel: { registerService(name: string, service: unknown): void }) => {
      if (!serves) return;
      try {
        const { INSTALLED_APP_CAPABILITIES_SERVICE } = await import('@objectstack/cloud-connection');
        const declaration: InstalledAppCapabilitiesDeclaration = {
          capabilities: INSTALLED_APP_CAPABILITIES,
          notLoaded: failed,
          databaseNotAsked: namedLedgerDir(plugins) === undefined && databaseReaderOf(plugins) === undefined,
        };
        kernel.registerService(INSTALLED_APP_CAPABILITIES_SERVICE, declaration);
      } catch { /* no install door in this deployment */ }
    },
  });
}

async function requiredByInstalledApps(plugins: readonly unknown[]): Promise<ReadonlyMap<string, readonly string[]>> {
  try {
    const { databaseIsShared, installedAppsRequiring, LocalManifestSource, PackageRecords } = await import('@objectstack/cloud-connection');
    const dir = namedLedgerDir(plugins);
    const ledger = new LocalManifestSource(dir);
    const offInFile = await switchedOff(plugins);
    const reader = dir === undefined ? databaseReaderOf(plugins) : undefined;
    const fromDatabase = reader && await withinLimit(reader.readBeforeStart(async (driver) =>
      databaseIsShared(driver)
        ? new PackageRecords(() => driver as PackageRecordDriver).readBeforeStart(ledger, offInFile ?? [])
        : undefined));
    const entries = fromDatabase?.entries ?? ledger.listWithoutAdopting().entries;
    // Only a host's own store knows what it switched off.
    const off = offInFile === undefined ? new Set<string>() : fromDatabase?.off ?? offInFile;
    return installedAppsRequiring(entries, INSTALLED_APP_CAPABILITIES, off);
  } catch (error) {
    if (error instanceof DatabaseNotRead) console.warn(chalk.yellow(`  ⚠ ${error.message}`));
    return new Map();
  }
}

class DatabaseNotRead extends Error {
  constructor(why: string) {
    super(`The database did not say which apps are installed: ${why.replace(/\.+$/, '')}. This start turns on no service for an `
      + `installed app. If one requires "automation", "triggers" or "approvals", restart the server once the database answers.`);
  }
}

/** `reading`, or {@link DatabaseNotRead} when it fails or takes longer than {@link DATABASE_LIMIT_MS}. */
async function withinLimit<T>(reading: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DatabaseNotRead(`no answer in ${DATABASE_LIMIT_MS / 1000} seconds`)), DATABASE_LIMIT_MS);
  });
  try {
    return await Promise.race([reading, late]);
  } catch (error) {
    throw error instanceof DatabaseNotRead ? error : new DatabaseNotRead(operatorFacingErrorText(error));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The packages switched off here, as the file under `OS_HOME` keeps them: `undefined` with a store of the host's own.
 * Asked as `AppPlugin` asks at this start, with no environment id, so both read one file, and one that cannot be read
 * switches nothing off.
 */
async function switchedOff(plugins: readonly unknown[]): Promise<ReadonlySet<string> | undefined> {
  const { FILE_PACKAGE_STATE_STORE, PACKAGE_STATE_STORE_PLUGIN_NAME } = await import('@objectstack/runtime');
  if (findPlugin(plugins, [PACKAGE_STATE_STORE_PLUGIN_NAME])) return undefined;
  return new Set(await FILE_PACKAGE_STATE_STORE.loadDisabledPackageIds(undefined));
}

/** A plugin whose hard dependency is not mounted would fail the whole start: refuse it here instead. */
export function refuseUnmetDependencies(plugin: unknown, kernel: { hasPlugin(name: string): boolean }): void {
  const wanted = (plugin as { dependencies?: readonly string[] }).dependencies ?? [];
  const unmet = wanted.filter((name) => !kernel.hasPlugin(name));
  if (unmet.length > 0) throw new Error(`it depends on ${unmet.join(', ')}, which this server does not run`);
}

const BOOT_HOOKS = ['kernel:ready', 'kernel:bootstrapped', 'kernel:listening'];

/**
 * Make `plugin` unable to fail the start it is mounted on: a throw of its
 * `init()`, its `start()` or a boot-phase hook it registers is handed to
 * `notLoaded`, and what is left of its boot is skipped. Its identity, its other
 * hooks and everything after the boot are untouched.
 */
export function keepStartAlive(plugin: unknown, notLoaded: (why: unknown) => void): void {
  let down = false;
  const held = (run: (...args: any[]) => unknown) => async (...args: any[]): Promise<void> => {
    if (down) return;
    try { await run(...args); } catch (why) { down = true; notLoaded(why); }
  };
  const target = plugin as Record<string, ((...args: any[]) => unknown) | undefined>;
  for (const phase of ['init', 'start']) {
    const own = target[phase];
    if (typeof own !== 'function') continue;
    target[phase] = held((ctx, ...rest) => own.call(plugin, Object.assign(Object.create(ctx), {
      hook: (name: string, handler: (...args: any[]) => unknown, ...more: unknown[]) =>
        ctx.hook(name, BOOT_HOOKS.includes(name) ? held(handler) : handler, ...more),
    }), ...rest));
  }
}
