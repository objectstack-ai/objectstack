// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44895] The packages installed on the running deployment, for a read-only
 * boot that has to know them.
 *
 * `os serve` reads them on `kernel:ready`, in the hook the install-local door
 * registers from its `start()`. A declaration boot composes that door for its
 * `init()` alone (`composeProviderForDeclarations`, or `composeForDeclarations`
 * for a host's own), so nothing read the ledger and a command that answers from
 * the permission sets answered without those of every installed app.
 *
 * The door that is composed is the one asked, so a host that keeps its ledger
 * elsewhere is read where it keeps it; the rules are the door's
 * (`registerInstalledPackagesForReading`, `@objectstack/cloud-connection`).
 *
 * [#44990] Most `os migrate` commands do not compose what `os serve` mounts
 * around the stack, so no door stands there. For them the probe constructs the
 * one `serve` would mount ({@link installLocalDoorFor}) and asks it, without
 * composing it: its `init()` declares a table, and a boot that does not hold its
 * DDL back would create it. A composition `serve` mounts no door on (a runtime
 * host kernel) serves no ledger either: {@link InstalledPackagesProbe.reading}
 * stays `null`, which every `os migrate` face says is NOT covered, never "none"
 * (`os audit verify` carries the `null` in its `--json` only).
 *
 * `os migrate value-shapes` and `files-to-references` read them too: the
 * verified run each records vouches for the tables of every installed app, so
 * neither records one while an app could not be read ({@link verifiedRunRefusal}),
 * and neither's dry run suggests that `--apply` then ({@link verifiedRunIncomplete}).
 * One run is not refused: it does the rest and ends with a failure ({@link dataInUseUnseen}).
 * Their `--apply` boots with {@link rewritingBoot} and {@link flushBeforeWriting}
 * as well, so an installed app's JSON columns are read as JSON there.
 *
 * [#45748] So do `blank-multi-values`, `blank-single-values`, `option-codes`,
 * `text-scalars`, `summary-nulls`, `stored-expressions`, `duplicates` and
 * `multi-value-columns`. They record no verified run, so nothing is refused:
 * each goes on over what loads, and asks {@link verifiedRunIncomplete} only for
 * the answer that takes the place of "nothing to do" while an app could not be
 * read or the host config could not be loaded (its `error` is the `incomplete`
 * member of their `--json` documents; its `refused` is not theirs to print).
 * The six that rewrite rows boot with {@link rewritingBoot} and
 * {@link flushBeforeWriting}; the two whose report body comes from
 * `@objectstack/objectql` drop its clean line with {@link withoutCleanAnswer}.
 *
 * [#45748] The four that walk one named object, `recompute-base-quantities`,
 * `recompute-home-amounts`, `record-currency-codes` and `unit-codes`, compose
 * them as well, so `--object` takes an installed app's object. Where it cannot,
 * the run is refused before any row is read and says why
 * ({@link refuseObjectOutOfReach}): the object is not declared while an app
 * could not be read or the host config could not be loaded, or the object is
 * an installed app's and kept in a datasource this boot cannot connect. Their
 * clean answer gives way to {@link verifiedRunIncomplete}'s, as above.
 *
 * [#46124] A deployment may consist of installed apps alone: no config, no
 * compiled artifact. These commands compose the apps there too, where `plan`,
 * `apply` and `unmapped-columns` do not. A run from a wrong directory looks the
 * same, so the boot measures what the database holds beside them
 * ({@link measureInstalledAppsAlone}), and an answer that leaves a table with
 * rows out is incomplete. Where no app object is loaded at all, one sentence
 * says why ({@link refuseWithoutAppObjects}).
 *
 * [#46275] The two commands that record a verified run ask the same of a boot
 * WITH a project ({@link withUnexaminedNamed}). Data in use that the run did not
 * see closes its gate; a leftover table is named, and the run is recorded.
 */

import chalk from 'chalk';
import { resolveStackCollection } from '@objectstack/core';
import type { InstalledPackageNotRead, InstalledPackagesReading } from '@objectstack/cloud-connection';
import { customizationBasePackageId } from '@objectstack/spec/kernel';
import { isMissingTableError, operatorFacingErrorText } from '@objectstack/types';
import { printInfo, printWarning, printWarningToStderr } from './format.js';
import { refuseUndeclaredObjects } from './migrate-object-scope.js';
import { SETUP_DATASOURCES_SERVICE, SETUP_OBJECTS_UNSETTLED_SERVICE, type SetupDatasourcesNotConnected } from './setup-datasources.js';

export interface InstalledPackagesProbe {
  /** Compose this last: it reads the ledger on `kernel:ready`. `null` when no door is composed. */
  readonly plugin: unknown;
  /** What the boot registered and what it could not; `null` before the boot, and without a door. */
  readonly reading: InstalledPackagesReading | null;
}

type InstallDoor = { registerInstalledPackagesForReading?: (ctx: unknown) => Promise<InstalledPackagesReading> };

/**
 * The install-local door `os serve` mounts on this composition by itself, by its
 * own rule (`Serve.planMarketplaceWiring`, never a copy of it): `null` where the
 * composition carries its own door, and on a runtime host kernel, which mounts
 * none. The caller composes it, or only asks it.
 */
export async function installLocalDoorFor(plugins: readonly unknown[]): Promise<object | null> {
  const { resolveCloudUrl, MarketplaceInstallLocalPlugin } = (await import(
    /* webpackIgnore: true */ '@objectstack/cloud-connection'
  )) as {
    resolveCloudUrl: () => string;
    MarketplaceInstallLocalPlugin: new (config?: { controlPlaneUrl?: string }) => object;
  };
  const isRuntimeHostKernel = composesRuntimeHost(plugins);
  // Imported here, not at the top: `serve` reaches this module's neighbours.
  const { default: Serve } = await import('../commands/serve.js');
  const marketplaceUrl = resolveCloudUrl();
  const wiring = Serve.planMarketplaceWiring({ isRuntimeHostKernel, marketplaceUrl, plugins });
  if (!wiring.cloudInstallLocal && !wiring.offlineInstallLocal) return null;
  return new MarketplaceInstallLocalPlugin({ controlPlaneUrl: marketplaceUrl || Serve.OFFLINE_CONTROL_PLANE });
}

/** A runtime host kernel serves many environments and mounts none of this itself. */
function composesRuntimeHost(plugins: readonly unknown[]): boolean {
  return plugins.some((p) => {
    const plugin = p as { name?: unknown; constructor?: { name?: string } } | null;
    return plugin?.name === 'com.objectstack.runtime.objectos-environment'
      || plugin?.constructor?.name === 'ObjectOSEnvironmentPlugin';
  });
}

/**
 * [#48201] The package-state store `os serve` mounts on this composition by
 * itself: `null` where the host registers one of its own, and on a runtime host
 * kernel. Its `init()` declares the shared table and, on a shared database,
 * answers which packages are switched off.
 */
export async function sharedPackageStateFor(plugins: readonly unknown[]): Promise<object | null> {
  if (composesRuntimeHost(plugins)) return null;
  const { default: Serve } = await import('../commands/serve.js');
  if (Serve.providesCapability(plugins, Serve.PACKAGE_STATE_IDENTITIES)) return null;
  const { SharedPackageStatePlugin } = await import('@objectstack/cloud-connection');
  return new SharedPackageStatePlugin();
}

/** Why a run that composed nothing looked at no installed package ({@link uncomposedInstalledPackagesReading}). */
const NOTHING_COMPOSED_HERE = 'this directory has no objectstack.config.ts and no compiled artifact, and this command does '
  + 'not cover a deployment that consists of installed apps alone. If the deployment has a project, run this from its root';

/**
 * [#44990] The ledger as a run that composes NOTHING reads it. In a directory
 * with neither a config nor a compiled artifact, `plan`, `apply` and
 * `unmapped-columns` compose the data stack alone. That is the first documented
 * mode of `os start` (an empty kernel, apps installed from the Console) and also
 * what a run from the wrong directory looks like, and a composition of the
 * platform without the project would list the columns the project adds to it as
 * orphaned. So each record there is named as not examined, never as "nothing to
 * do", and nothing is said against the package.
 */
export async function uncomposedInstalledPackagesReading(): Promise<InstalledPackagesReading> {
  const { LocalManifestSource } = await import('@objectstack/cloud-connection');
  const { dir, entries, files, skipped } = new LocalManifestSource().listWithoutAdopting();
  const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
  return {
    ledger: dir,
    read: [],
    notRead: [
      ...skipped.map(({ file, cause }): InstalledPackageNotRead => ({
        file, id: null, version: null, reason: 'unreadable_file', message: cause instanceof Error ? cause.message : String(cause),
      })),
      ...entries.map((entry, i): InstalledPackageNotRead => ({
        file: files[i]!,
        id: text(entry?.manifestId),
        version: text(entry?.version),
        reason: 'not_registered',
        message: NOTHING_COMPOSED_HERE,
      })),
    ],
  };
}

type HookContext = {
  hook: (name: string, handler: () => Promise<void>) => void;
  getService: (name: string) => unknown;
};
type InstalledRegistry = {
  getPackage?: (id: string) => { source?: unknown; manifest?: { defaultDatasource?: unknown } } | undefined;
  getObjectOwner?: (name: string) => { packageId?: unknown } | undefined;
};

/** Per engine: the datasources the installed packages declare and the served boot would connect ({@link connectInstalledDatasources}). */
const ASKED_FOR = new WeakMap<object, Set<string>>();

/**
 * [#44990] Connect the datasources the installed packages declare, as the served
 * boot does after it registers each one (`connectPackageDatasources`, the one
 * path). Through the `datasource-connection` service this boot publishes, so the
 * connect policy, the held-back DDL and the write guard are the ones the
 * compiled packages' datasources meet.
 *
 * Read off the whole install record, as the install door reads it: a list, or a
 * map at the top level, and for a bundle the datasources and objects of every
 * member together, since one member's object may live in another's datasource.
 */
async function connectInstalledDatasources(ctx: HookContext, { ledger, read }: InstalledPackagesReading): Promise<void> {
  const engine = ctx.getService('objectql') as { convertPackageBodyForward?: (body: unknown) => unknown };
  const asked = new Set<string>();
  ASKED_FOR.set(engine, asked);
  const { connectPackageDatasources } = await import('@objectstack/runtime');
  const { isDatasourceAddressed } = await import('@objectstack/service-datasource');
  const { LocalManifestSource } = await import('@objectstack/cloud-connection');
  const { entries } = new LocalManifestSource(ledger).listWithoutAdopting();
  for (const { id, version } of read) {
    const record = entries.find((entry) => entry?.manifestId === id)?.manifest;
    const body = (engine.convertPackageBodyForward?.(record) ?? record) as Record<string, any>;
    const top = body.datasources;
    const datasources: any[] = top && typeof top === 'object' && !Array.isArray(top)
      ? Object.entries<any>(top).map(([name, definition]) => ({ name, ...definition }))
      : resolveStackCollection(body, 'datasources');
    const objects = resolveStackCollection(body, 'objects') as Array<{ name?: string; datasource?: string }>;
    for (const datasource of datasources) {
      if (datasource?.name && datasource.active !== false && isDatasourceAddressed(datasource, { objects })) asked.add(datasource.name);
    }
    await connectPackageDatasources(ctx as never, {
      appId: id,
      source: 'os migrate',
      datasources,
      owned: datasources.map((datasource) => ({ datasource, owner: { packageId: id, packageVersion: version } })),
      objects,
      installed: true,
    });
  }
}

/**
 * [#44990] The datasource an installed app keeps `objectName` in while this boot
 * has no connection to it, or `null`. An object that names the datasource itself
 * has no driver then. One kept there by its package's `defaultDatasource` is
 * answered the engine's fallback, the primary, and a plan would create its table
 * in a database it does not belong in. A default datasource the served boot does
 * not ask for either (no `autoConnect`, inactive) is no such case: the primary
 * is where the served engine keeps those tables too.
 */
export function unavailableDatasource(
  kernel: unknown,
  objectName: string,
): { package: string; datasource: string } | null {
  const service = <T>(name: string): T | undefined => {
    try { return (kernel as { getService?: (n: string) => T } | null)?.getService?.(name); } catch { return undefined; }
  };
  const engine = service<{
    registry?: InstalledRegistry;
    resolveEffectiveDatasource?: (name: string) => string | undefined;
    getDriverForObject?: (name: string) => unknown;
  }>('objectql');
  const registry = engine?.registry;
  const owner = registry?.getObjectOwner?.(objectName)?.packageId;
  const pkg = typeof owner === 'string' ? registry?.getPackage?.(owner) : undefined;
  if (pkg?.source !== 'marketplace') return null;
  // A binding of the object's own, a mapping rule, or the live default datasource.
  const bound = engine?.resolveEffectiveDatasource?.(objectName);
  if (bound !== undefined) {
    return engine?.getDriverForObject?.(objectName) ? null : { package: owner as string, datasource: bound };
  }
  const datasource = pkg.manifest?.defaultDatasource;
  if (typeof datasource !== 'string' || datasource === 'default') return null;
  const state = service<{ getConnectionState?: (name: string) => { availability?: unknown } | undefined }>('datasource-connection')
    ?.getConnectionState?.(datasource);
  const outOfReach = ASKED_FOR.get(engine!)?.has(datasource) || (state !== undefined && state.availability !== 'available');
  return outOfReach ? { package: owner as string, datasource } : null;
}

/**
 * Build the probe over the plugins this boot composes. `connectDatasources`: the
 * boot plans the tables of the declared datasources, so those of the installed
 * packages are connected too.
 */
export async function createInstalledPackagesProbe(
  composed: readonly unknown[],
  options: { connectDatasources?: boolean } = {},
): Promise<InstalledPackagesProbe> {
  // Imported here, not at the top: `serve` reaches this module's neighbours.
  const { default: Serve } = await import('../commands/serve.js');
  // The last one, as the kernel keeps the last plugin registered under a name.
  const door = ([...composed].reverse()
    .find((p) => Serve.providesCapability([p], Serve.INSTALL_LOCAL_IDENTITIES))
    ?? await installLocalDoorFor(composed)) as InstallDoor | null;
  if (!door) return { plugin: null, reading: null };
  if (typeof door.registerInstalledPackagesForReading !== 'function') {
    throw new Error(
      'The packages installed on this deployment cannot be read: the composed install door has no '
      + '`registerInstalledPackagesForReading`. @objectstack/cli and @objectstack/cloud-connection must come from the '
      + 'same release.',
    );
  }
  let reading: InstalledPackagesReading | null = null;
  return {
    plugin: {
      name: 'com.objectstack.cli.installed-packages-reading',
      version: '1.0.0',
      init: async (): Promise<void> => { /* the ledger is read once every plugin has declared */ },
      start: async (ctx: HookContext): Promise<void> => {
        ctx.hook('kernel:ready', async () => {
          reading = await door.registerInstalledPackagesForReading!(ctx);
          if (options.connectDatasources && reading.read.length > 0) await connectInstalledDatasources(ctx, reading);
        });
      },
    },
    get reading(): InstalledPackagesReading | null { return reading; },
  };
}

/** One installed package that was not read, as an operator reads it. */
export function describeInstalledPackageNotRead(pkg: InstalledPackageNotRead, ledger: string): string {
  const who = pkg.id === null ? `The install record ${pkg.file} (in ${ledger})` : `The installed package ${pkg.id}${pkg.version ? `@${pkg.version}` : ''}`;
  if (pkg.message === NOTHING_COMPOSED_HERE) return `${who} was not examined: ${pkg.message}.`;
  const why: Record<InstalledPackageNotRead['reason'], string> = {
    unreadable_file: 'could not be read. Repair the file, or install the package again',
    incompatible_protocol: 'was built for another protocol major, and this release does not load it. Install a version built for this release',
    not_registered: 'could not be loaded. Fix what is named here, or install a version that loads',
  };
  return `${who} ${why[pkg.reason]}: ${pkg.message.replace(/\.$/, '')}.`;
}

/**
 * Where the installed packages were read from, and which: printed on every run.
 * The ledger follows `OS_HOME`, and `os start` picks a home of its own when that
 * is unset, so a run from another environment reads a directory that is not
 * the deployment's and finds nothing in it.
 */
export function describeInstalledPackagesRead({ ledger, readFrom = ledger, read, notRead }: InstalledPackagesReading): string {
  if (read.length === 0 && notRead.length === 0) {
    return `Installed packages: none found in ${readFrom}. If packages are installed on this deployment, run this again `
      + 'with the OS_HOME it runs with (`os start` prints it as Home).';
  }
  const named = read.map(({ id, version }) => `${id}@${version}`).join(', ');
  return `Installed packages: ${read.length} read from ${readFrom}${named ? ` (${named})` : ''}`;
}

/** What {@link installedPackagesOf} reads: a booted stack's composition. */
type ReadComposition = {
  readonly servedBoot?: { readonly mirrored: boolean; readonly reason?: string };
  readonly installedAppsAlone?: InstalledAppsAlone;
  readonly installedPackages?: { readonly reading: InstalledPackagesReading | null };
  readonly hostConfigPath?: string | null;
  readonly hostConfigLoaded?: boolean;
};

/**
 * [#44990] What this boot read of the installed packages: the `installedPackages`
 * member of the `--json` documents. `null` where no install record was looked at.
 */
export function installedPackagesOf(composition: ReadComposition): InstalledPackagesReading | null {
  return composition.installedPackages?.reading ?? null;
}

/** How many installed packages this boot could not read. An answer given while there is one is incomplete. */
export function unreadInstalledPackages(composition: ReadComposition): number {
  return installedPackagesOf(composition)?.notRead.length ?? 0;
}

/**
 * [#44990] The text face of {@link installedPackagesOf}: where the packages were
 * read from and which, then each one that could not be read, with what this
 * command's answer is missing for it (`missing`, a whole sentence).
 */
export function describeInstalledPackages(composition: ReadComposition, missing: string): { read: string; unread: string[] } {
  const reading = installedPackagesOf(composition);
  if (reading === null) {
    const why = composition.hostConfigPath && composition.hostConfigLoaded === false
      ? 'The host config could not be loaded'
      : 'This composition has no install door of its own to read them through';
    return {
      read: `Installed packages: NOT covered. ${why}, so no install record was looked at, and whether packages are `
        + 'installed on this deployment is not known here.',
      unread: [],
    };
  }
  return {
    read: describeInstalledPackagesRead(reading),
    unread: reading.notRead.map((pkg) => `${describeInstalledPackageNotRead(pkg, reading.readFrom ?? reading.ledger)} ${missing}`),
  };
}

/** Print {@link describeInstalledPackages}. */
export function printInstalledPackages(composition: ReadComposition, missing: string): void {
  const { read, unread } = describeInstalledPackages(composition, missing);
  printInfo(read);
  if (unread.length > 0) {
    printWarning(`${unread.length} installed package(s) could not be read, so this answer is INCOMPLETE:`);
    for (const line of unread) console.log(chalk.yellow(`      • ${line}`));
  }
  if (composition.installedAppsAlone === undefined) return;
  if (!hasProject(composition)) printInfo(`${NO_PROJECT_HERE}, so this run covers ${coveredAlone(composition)} alone.`);
  const unreached = objectsUnreached(composition);
  if (unreached !== null) printWarning(`This answer is INCOMPLETE: ${unreached}. ${reachTheDatasources(composition)}`);
  const external = externalObjects(composition);
  if (external !== null) printInfo(`Not examined, by design: ${external}.${filesOfExternal(composition)}`);
  const outside = tablesOutside(composition);
  if (outside !== null) printWarning(`This answer is INCOMPLETE: ${outside}. ${waysOut(composition)}`);
}

/** How the two shapes of a missing project are named, for a run and for a refusal. */
const NO_PROJECT_HERE = 'This directory has no objectstack.config.ts and no compiled artifact';

/** Was a project composed here: a config, or a compiled artifact? */
const hasProject = (composition: ReadComposition): boolean => composition.servedBoot?.reason !== 'nothing-to-compose';

/**
 * [#46124] What the database of an installs-only boot holds that the boot does
 * not declare ({@link measureInstalledAppsAlone}). [#46275] For the commands that
 * record a verified run, of a boot with a project too ({@link withUnexaminedNamed}).
 */
export interface InstalledAppsAlone {
  /** Tables of an app, with rows in them, that nothing this boot composed declares. */
  readonly undeclared: readonly string[];
  /** Why the database could not be asked, or `null` when it was. `undeclared` says nothing then. */
  readonly unread: string | null;
  /**
   * An object stored in the database (a `sys_metadata` row of an object: one
   * made in Studio, or an installed app's own as changed there) is loaded beside
   * the installed apps. A full-scope `--apply` ran here before the installed apps
   * were composed, so it is not refused over what is undeclared, nor over an app
   * that does not load or whose datasource cannot be connected: it does the rest,
   * names what was not examined and records no verified run ({@link dataInUseUnseen}).
   */
  readonly studioObjects: boolean;
  /** The files of the ledger that cannot be read at all: that `--apply` was refused over these before too, and still is. */
  readonly brokenRecords: readonly string[];
  /** The objects kept in a datasource this boot could not connect ({@link unreachedDatasource}): none was examined. */
  readonly outOfReach: readonly ObjectOutOfReach[];
  /** Those of {@link outOfReach} in a datasource declared external. The two commands set them apart ({@link withExternalApart}). */
  readonly onExternal?: readonly string[];
  /**
   * [#47951] The objects kept in a datasource that declares `schemaMode: 'external'`
   * or `'validate-only'`, set apart from {@link outOfReach}: another system owns
   * that database, and this boot never connects it, up or down. None is examined,
   * each is named, and none stops a run or closes its gate.
   */
  readonly external?: readonly ObjectOutOfReach[];
  /** Those of {@link external} with a file field: what an unexamined file reference means is said for them. */
  readonly externalWithFiles?: readonly string[];
  /** Those of their datasources that were made in Setup, where this boot connects none or did not get to this one. */
  readonly madeInSetup?: readonly string[];
  /** [#47949] On a boot that connects the datasources made in Setup: those it could not connect, with the reason. */
  readonly setupNotConnected?: SetupDatasourcesNotConnected;
}

/** One object whose datasource could not be connected, and the package it is of. */
export interface ObjectOutOfReach {
  readonly object: string;
  readonly package: string;
  readonly datasource: string;
}

/** The parts of a registered object's contributor (`ObjectContributor`, `@objectstack/objectql`) this reads. */
interface ObjectLayer {
  readonly ownership?: string;
  readonly definition?: { readonly _provenance?: unknown };
}

/**
 * Is this layer an object row of `sys_metadata`? The boot marks each one it
 * loads (`_provenance: 'org'`, `loadMetaFromDb`), and the mark stays when an
 * installed app registers the same object over it. ⛔ Not asked by package id: a
 * row may carry an installed app's id, and one install record may hold several
 * packages under ids of their own. A stored extension is no such row: without
 * the app it extends, it is no object.
 */
const isStoredObject = ({ ownership, definition }: ObjectLayer): boolean =>
  ownership !== 'extend' && definition?._provenance === 'org';

/** The columns the SQL driver creates on every table (`BUILTIN_COLUMNS`, `@objectstack/driver-sql`). */
const DRIVER_COLUMNS = "'id', 'created_at', 'updated_at'";

/** The statement that lists the tables this platform's driver created: those with every one of {@link DRIVER_COLUMNS}. */
const DRIVER_TABLES_SQL: Readonly<Record<string, string>> = {
  sqlite: 'SELECT m.name AS table_name FROM sqlite_master AS m, pragma_table_info(m.name) AS c '
    + `WHERE m.type = 'table' AND c.name IN (${DRIVER_COLUMNS}) GROUP BY m.name HAVING COUNT(*) = 3`,
  postgres: 'SELECT c.table_name AS table_name FROM information_schema.columns c JOIN information_schema.tables t '
    + 'ON t.table_schema = c.table_schema AND t.table_name = c.table_name '
    + "WHERE c.table_schema = ANY (current_schemas(false)) AND t.table_type = 'BASE TABLE' "
    + `AND c.column_name IN (${DRIVER_COLUMNS}) GROUP BY c.table_schema, c.table_name HAVING COUNT(*) = 3`,
  mysql: 'SELECT c.table_name AS table_name FROM information_schema.columns c JOIN information_schema.tables t '
    + 'ON t.table_schema = c.table_schema AND t.table_name = c.table_name '
    + "WHERE c.table_schema = DATABASE() AND t.table_type = 'BASE TABLE' "
    + `AND c.column_name IN (${DRIVER_COLUMNS}) GROUP BY c.table_name HAVING COUNT(*) = 3`,
};

/**
 * [#46124] Is a boot of installed apps with no project beside them the whole
 * deployment? `null` where the question does not arise: a project was composed,
 * or no app is installed.
 *
 * A deployment made of installed apps alone and a run from a wrong directory
 * compose the same set. The database tells them apart: an app's table that
 * holds rows and that nothing here declares belongs to a project run from
 * elsewhere, or was left by an app since uninstalled (an uninstall keeps the
 * tables). Which of the two is not recorded anywhere, so it is not guessed.
 *
 * A table counts when the driver created it (it has the three columns every
 * such table has), it is not one of the platform's, and it holds a row: an
 * empty one stores nothing to check, and other software's tables are not ours.
 * Reads only. A database that cannot be asked is `unread`, never "nothing else".
 */
export async function measureInstalledAppsAlone(boot: MeasuredBoot): Promise<InstalledAppsAlone | null> {
  return hasProject(boot.composition) || !hasInstalledPackages(boot.composition) ? null : measureUnexamined(boot);
}

/** The parts of a booted stack {@link measureUnexamined} reads. */
interface MeasuredBoot {
  readonly composition: ReadComposition;
  readonly driver: unknown;
  readonly kernel: { getService(name: string): unknown };
}

/**
 * [#46275] The boot of a command that records a verified run, with what it does
 * not examine measured whatever it composes: with a project, and without an
 * installed app too. Called by those commands alone, so no other answer changes.
 * Not where the host config could not be loaded: what the project declares is
 * not known then, and the answer says that instead.
 *
 * `covered` answers the objects the command checks, and is the command's own
 * walk asked with no row (`fileFields`: what it checks is file fields): an object without a field it checks is passed over
 * when its datasource is up, so nothing was missed when it is down. An object of an
 * external datasource is set apart, and does not close the gate ({@link withExternalApart}).
 *
 * Reads only: the catalog once, and at most one row of each table that nothing
 * declares. No declared table is read, so the size of the database does not count.
 */
export async function withUnexaminedNamed<S extends {
  readonly composition: ReadComposition & { installedAppsAlone?: InstalledAppsAlone };
  readonly driver?: unknown;
  readonly kernel: { getService(name: string): unknown };
  shutdown(): Promise<void>;
}>(stack: S, covered: (engine: any) => Promise<readonly string[]>, { fileFields = false } = {}): Promise<S> {
  const { composition } = stack;
  if (composition.hostConfigPath && composition.hostConfigLoaded === false) return stack;
  try {
    const measured = composition.installedAppsAlone ?? await measureUnexamined({ composition, driver: stack.driver, kernel: stack.kernel });
    composition.installedAppsAlone = measured;
    withExternalApart(composition);
    const { outOfReach, external = [] } = composition.installedAppsAlone;
    const named = outOfReach.length > 0 && (hasProject(composition) || measured.studioObjects);
    if (named || (fileFields && external.length > 0)) {
      const checked = new Set(await covered(stack.kernel.getService('objectql')));
      composition.installedAppsAlone = {
        ...composition.installedAppsAlone,
        ...(named ? { outOfReach: outOfReach.filter(({ object }) => checked.has(object)) } : {}),
        ...(fileFields ? { externalWithFiles: external.map(({ object }) => object).filter((object) => checked.has(object)) } : {}),
      };
    }
  } catch (error) {
    await stack.shutdown();
    throw error;
  }
  return stack;
}

/**
 * [#47951] `composition`, with {@link InstalledAppsAlone.external} set apart from
 * the objects whose datasource could not be connected. For the commands that
 * record a verified run: on the boot that decides whether `--apply` is refused, and
 * on the one that does the work. The others answer as they did.
 */
export function withExternalApart<C extends { installedAppsAlone?: InstalledAppsAlone }>(composition: C): C {
  const alone = composition.installedAppsAlone;
  if (!alone?.onExternal?.length) return composition;
  const { onExternal, ...rest } = alone;
  const isExternal = ({ object }: ObjectOutOfReach): boolean => onExternal.includes(object);
  composition.installedAppsAlone = {
    ...rest, outOfReach: alone.outOfReach.filter((far) => !isExternal(far)), external: alone.outOfReach.filter(isExternal),
  };
  return composition;
}

/**
 * The datasource `objectName` is kept in while this boot has no connection to
 * it, whoever declares the object: {@link unavailableDatasource} for an installed
 * app's, and for any other a binding that the engine has no driver for.
 */
function unreachedDatasource(kernel: MeasuredBoot['kernel'], objectName: string): { package: string; datasource: string } | null {
  const installed = unavailableDatasource(kernel, objectName);
  if (installed !== null) return installed;
  const engine = kernel.getService('objectql') as {
    registry?: InstalledRegistry;
    resolveEffectiveDatasource?: (name: string) => string | undefined;
    getDriverForObject?: (name: string) => unknown;
  } | undefined;
  const datasource = engine?.resolveEffectiveDatasource?.(objectName);
  const owner = engine?.registry?.getObjectOwner?.(objectName)?.packageId;
  // [#47949] One made in Setup that this boot did not connect holds what the server serves of it, also where an
  // app made in Studio has records in the default database: whether the datasource has newer ones is not known here.
  const meant = datasource !== undefined && setupNotConnectedOf(kernel)?.has(datasource)
    ? datasource
    : setupService(kernel, SETUP_OBJECTS_UNSETTLED_SERVICE)?.get(objectName);
  if (meant !== undefined) return { package: typeof owner === 'string' ? owner : 'an unknown package', datasource: meant };
  if (datasource === undefined || engine?.getDriverForObject === undefined || engine.getDriverForObject(objectName)) return null;
  return { package: typeof owner === 'string' ? owner : 'an unknown package', datasource };
}

/** What {@link SETUP_DATASOURCES_SERVICE} says, on a boot that connects the datasources made in Setup. */
const setupNotConnectedOf = (kernel: MeasuredBoot['kernel']): SetupDatasourcesNotConnected | undefined => setupService(kernel, SETUP_DATASOURCES_SERVICE);

function setupService(kernel: MeasuredBoot['kernel'], name: string): ReadonlyMap<string, string> | undefined {
  try {
    const tried = kernel.getService(name);
    return tried instanceof Map ? tried : undefined;
  } catch {
    return undefined;
  }
}

/** What `sys_metadata` holds of the datasources an object is out of reach in ({@link storedDatasources}). */
interface StoredDatasources {
  /** Those made in Setup that this boot has no verdict on: each lives in a stored row alone. */
  readonly madeInSetup: readonly string[];
  /** The `schemaMode` each stored definition declares, by name. */
  readonly modes: ReadonlyMap<string, unknown>;
  /** {@link InstalledAppsAlone.setupNotConnected}. */
  readonly setupNotConnected?: SetupDatasourcesNotConnected;
}

/**
 * Those of `datasources` that have a stored row, as Setup writes one. A boot here
 * has no verdict on the connection of one made in Setup, unless it connects them
 * (`./setup-datasources.ts`) or the host brings `DatasourceAdminServicePlugin`
 * itself: then it has one, and the stored mode still counts. A legacy organization's row declares no mode here, as the server
 * leaves it out; where the database gives no answer which rows those are, none
 * does, so the check closes. A row that cannot be read names none.
 */
async function storedDatasources(kernel: MeasuredBoot['kernel'], datasources: readonly string[]): Promise<StoredDatasources> {
  const service = <T>(name: string): T | undefined => {
    try { return kernel.getService(name) as T; } catch { return undefined; }
  };
  const asked = new Set(datasources);
  const modes = new Map<string, unknown>();
  if (asked.size === 0) return { madeInSetup: [], modes };
  const connection = service<{ getConnectionState?: (name: string) => unknown }>('datasource-connection');
  const engine = service<{
    find?: (object: string, options: object) => Promise<Array<{ id?: unknown; name?: unknown; metadata?: unknown }>>;
    getDriverForObject?: (name: string) => unknown;
  }>('objectql');
  let madeInSetup: string[] = [];
  try {
    const rows = (await engine?.find?.('sys_metadata', { where: { type: 'datasource', state: 'active' }, fields: ['id', 'name', 'metadata'], context: { isSystem: true } }) ?? [])
      .flatMap(({ id, name, metadata }) => (typeof name === 'string' && asked.has(name) ? [{ id, name, metadata }] : []));
    madeInSetup = [...new Set(rows.map(({ name }) => name))].filter((name) => connection?.getConnectionState?.(name) === undefined).sort();
    if (rows.length > 0) {
      const { readLegacyOrganizationRows } = await import('@objectstack/metadata-core');
      const legacy = await readLegacyOrganizationRows(engine?.getDriverForObject?.('sys_metadata'));
      for (const { id, name, metadata } of rows) if (!legacy.has(String(id))) modes.set(name, schemaModeOf(metadata));
    }
  } catch { /* unanswered: no stored mode counts, and what is out of reach closes the check */ }
  const tried = setupNotConnectedOf(kernel);
  if (tried === undefined) return { madeInSetup, modes };
  // A row with no verdict is one this boot did not take up: the server restores none of those.
  const setupNotConnected = new Map([...tried].filter(([name]) => asked.has(name)));
  for (const name of madeInSetup) if (!tried.has(name)) setupNotConnected.set(name, 'its stored definition is one that the server does not restore');
  return { madeInSetup: [], modes, setupNotConnected };
}

/** The `schemaMode` in a stored datasource definition. One that does not parse declares none. */
function schemaModeOf(metadata: unknown): unknown {
  try {
    return (typeof metadata === 'string' ? JSON.parse(metadata) : metadata)?.schemaMode;
  } catch {
    return undefined;
  }
}

/** What a boot leaves unexamined ({@link InstalledAppsAlone}). */
async function measureUnexamined({ composition, driver, kernel }: MeasuredBoot): Promise<InstalledAppsAlone> {
  const engine = kernel.getService('objectql') as {
    registry?: { getAllObjects?: () => unknown[]; getObjectContributors?: (name: string) => ObjectLayer[] };
    listDatasourceDefs?: () => ReadonlyArray<{ name: string; schemaMode?: string }>;
  } | undefined;
  const registry = engine?.registry;
  const objects = registry?.getAllObjects?.() ?? [];
  const studioObjects = objects.some((object) => {
    const name = (object as { name?: unknown } | null)?.name;
    return typeof name === 'string' && !name.startsWith('sys_') && (registry?.getObjectContributors?.(name) ?? []).some(isStoredObject);
  });
  const brokenRecords = (await uncomposedInstalledPackagesReading()).notRead
    .filter((pkg) => pkg.reason === 'unreadable_file').map((pkg) => pkg.file);
  const outOfReach = objects.flatMap((object): ObjectOutOfReach[] => {
    const name = (object as { name?: unknown } | null)?.name;
    const unavailable = typeof name === 'string' ? unreachedDatasource(kernel, name) : null;
    return unavailable === null ? [] : [{ object: name as string, ...unavailable }];
  }).sort((a, b) => (a.object < b.object ? -1 : 1));
  // What the datasource declares, and nothing else: a missing or mistyped mode is a datasource of this platform's,
  // and an object's own `external` block says nothing of who owns the database.
  // The definition of one made in Setup is its stored row; one in code of the same name wins, as on the server.
  const { madeInSetup, modes: stored, setupNotConnected } = await storedDatasources(kernel, outOfReach.map(({ datasource }) => datasource));
  const modes = new Map<string, unknown>([...stored, ...(engine?.listDatasourceDefs?.() ?? []).map(({ name, schemaMode }) => [name, schemaMode] as const)]);
  const externalDatasources = new Set([...modes].filter(([, mode]) => mode === 'external' || mode === 'validate-only').map(([name]) => name));
  const onExternal = outOfReach.filter(({ datasource }) => externalDatasources.has(datasource)).map(({ object }) => object);
  const unread = (why: string): InstalledAppsAlone => ({ undeclared: [], unread: why, studioObjects, brokenRecords, outOfReach, onExternal, madeInSetup, setupNotConnected });
  const { buildKnownTableNames, readManagedTableNames, resolvePlannedDriverExec, rotationBaseOf } = await import('./unmanaged-tables.js');
  const { dialectOfDriver } = await import('@objectstack/metadata-core');
  const { hasPlatformObjectPrefix } = await import('@objectstack/spec/system');
  const { normalizeRows } = await import('@objectstack/metadata-protocol');
  const { isResultSet } = await import('../commands/migrate/duplicates.js');
  const exec = resolvePlannedDriverExec(driver);
  const dialect = dialectOfDriver(driver as Parameters<typeof dialectOfDriver>[0]);
  const listSql = DRIVER_TABLES_SQL[dialect];
  if (exec === null || listSql === undefined) return unread('its driver has no catalog this command can read');
  const known = buildKnownTableNames(readManagedTableNames(driver) ?? new Set(), objects, []);
  try {
    const catalog = await exec(listSql, []);
    if (!isResultSet(catalog)) return unread('its table catalog gave no answer');
    const listed = normalizeRows(catalog).map((row) => row.table_name).filter((name): name is string => typeof name === 'string');
    const undeclared = new Set<string>();
    for (const table of listed) {
      const base = rotationBaseOf(table) ?? table;
      if (hasPlatformObjectPrefix(table) || known.has(table) || known.has(base) || undeclared.has(base)) continue;
      const quoted = dialect === 'mysql' ? `\`${table.replaceAll('`', '``')}\`` : `"${table.replaceAll('"', '""')}"`;
      if (normalizeRows(await exec(`SELECT 1 AS found FROM ${quoted} LIMIT 1`, [])).length > 0) undeclared.add(base);
    }
    return { undeclared: [...undeclared].sort(), unread: null, studioObjects, brokenRecords, outOfReach, onExternal, madeInSetup, setupNotConnected };
  } catch (error) {
    return unread(error instanceof Error ? error.message : String(error));
  }
}

/** The end of an answer that would say "nothing to do" had every installed package been read. */
export function incompleteAnswer(composition: ReadComposition, found: string): string | null {
  const unread = unreadInstalledPackages(composition);
  return unread === 0 ? null : `${found} in what could be read, but ${unread} installed package(s) could not be read (named above).`;
}

/** The error a write is refused with while an installed package could not be read. */
export const INSTALLED_PACKAGES_NOT_READ = 'installed_packages_not_read';

/**
 * The packages a write is refused over. Not the ones a run that composed no
 * deployment left unexamined: nothing is wrong with those, no other version of
 * them would change it, and that run reaches the metadata tables alone.
 */
export const refusedOver = (composition: ReadComposition): InstalledPackageNotRead[] =>
  (installedPackagesOf(composition)?.notRead ?? []).filter((pkg) => pkg.message !== NOTHING_COMPOSED_HERE);

/** The packages of `notRead` as a refusal names them: `id@version`, or the install record's file. */
const namesOf = (notRead: readonly InstalledPackageNotRead[]): string =>
  notRead.map((pkg) => (pkg.id === null ? pkg.file : `${pkg.id}${pkg.version ? `@${pkg.version}` : ''}`)).join(', ');

/**
 * [#44990] Why a write is refused over an incomplete reading, or `null` when
 * every installed package was read. Only a write that would lose data or place
 * something for good on the missing answer asks this; every other run goes on
 * and names the package. `because` completes "…could not be read, so …".
 * `untouched` is for a caller with something to add to "Nothing was written."
 */
export function refusalWhileUnread(
  composition: ReadComposition,
  because: string,
  untouched = 'Nothing was written.',
  notRead = refusedOver(composition),
): string | null {
  if (notRead.length === 0) return null;
  const named = namesOf(notRead);
  return `Refused: ${notRead.length} installed package(s) could not be read (${named}), so ${because} ${untouched} Install a `
    + 'version of each that this release loads, or uninstall it on the release you are running, then run this again. An install '
    + 'record that cannot be read is repaired, or removed.';
}

/**
 * Why a run may not record a verified scan of every table, or `null`. A data
 * migration's verified record vouches for the stored values of the whole
 * deployment, so it is refused while an installed package could not be read
 * (its tables were not scanned), and while the host config could not be loaded
 * (`unloadable`, `describeUnloadableHostConfig`): which packages are installed
 * is not known then. [#46124] And while the installed apps were composed with no
 * project beside them and the database holds rows none of them declares, or an
 * app keeps an object in a datasource that could not be connected
 * ({@link measureInstalledAppsAlone}). Where {@link InstalledAppsAlone.studioObjects}
 * keeps that run open, it is refused over an install record that cannot be read
 * at all and nothing else. With a project it is refused over neither of the two:
 * {@link dataInUseUnseen} closes its gate instead. `because` completes "…could not be read, so …".
 *
 * `untouched` is the caller's claim about what this run has done to the
 * database so far, and only the caller knows it: "Nothing was written." holds
 * for a refusal given before the writing boot, never for one given after that
 * boot's schema sync. The `unloadable` line carries the same claim, through
 * `describeUnloadableHostConfig`'s `noDdlExecuted`, which only the first site
 * passes.
 */
export function verifiedRunRefusal(
  composition: ReadComposition,
  because: string,
  unloadable: string | null,
  untouched: string,
): { error: string; message: string } | null {
  if (unloadable !== null) return { error: HOST_CONFIG_UNLOADABLE, message: unloadable };
  const refused = refusalWhileUnread(composition, because, untouched, verifiedRunRefusedOver(composition));
  if (refused !== null) return { error: INSTALLED_PACKAGES_NOT_READ, message: refused };
  if (hasProject(composition) || composition.installedAppsAlone?.studioObjects === true) return null;
  const refuse = (error: string, gap: string, wayOut: string) => ({
    error,
    message: `Refused: ${gap}, and the verified run this records would vouch for them unexamined. `
      + `${untouched} ${wayOut} A run narrowed with --object is not refused: it records nothing.`,
  });
  const unreached = objectsUnreached(composition);
  if (unreached !== null) return refuse(INSTALLED_PACKAGES_NOT_READ, unreached, reachTheDatasources(composition, ' Then run this again.'));
  const outside = tablesOutside(composition);
  return outside === null ? null : refuse(TABLES_NOT_DECLARED, outside, waysOut(composition));
}

/** The error a verified run's `--apply` is refused with while the host config exists and cannot be loaded. */
export const HOST_CONFIG_UNLOADABLE = 'host_config_unloadable';

/**
 * Why the answer of a verified run's scan does not cover the whole deployment,
 * or `null` when it does: the shapes {@link verifiedRunRefusal} refuses a
 * full-scope `--apply` over, so a dry run that found nothing wrong never ends
 * by suggesting that `--apply`. `error` is the code that `--apply` is refused
 * with (the `incomplete` member of the `--json` documents); `answer` ends the
 * text face's report that found nothing wrong (`found`, as in
 * {@link incompleteAnswer}); `refused` says what `--apply` waits for.
 */
export function verifiedRunIncomplete(
  composition: ReadComposition,
  found: string,
  unloadable: string | null,
): { error: string; answer: string; refused: string } | null {
  if (unloadable !== null) {
    return {
      error: HOST_CONFIG_UNLOADABLE,
      answer: `${found} in what could be read, but the host config ${composition.hostConfigPath} could not be loaded, so `
        + 'which packages are installed on this deployment is not known.',
      refused: '--apply is refused until the host config loads.',
    };
  }
  const answer = incompleteAnswer(composition, found);
  if (answer !== null) {
    return {
      error: INSTALLED_PACKAGES_NOT_READ,
      answer,
      refused: verifiedRunRefusedOver(composition).length === 0 && refusedOver(composition).length > 0
        ? WOULD_NOT_RECORD
        : '--apply is refused until each installed package named above can be read.',
    };
  }
  const unreached = objectsUnreached(composition);
  if (unreached !== null) {
    return {
      error: INSTALLED_PACKAGES_NOT_READ,
      answer: `${found} in what could be read, but ${unreached}.`,
      refused: hasProject(composition) || composition.installedAppsAlone?.studioObjects === true
        ? WOULD_NOT_RECORD
        : '--apply is refused until each datasource named above can be connected.',
    };
  }
  const outside = tablesOutside(composition);
  return outside === null
    ? null
    : {
        error: TABLES_NOT_DECLARED,
        answer: `${found} in ${hasProject(composition) ? 'what is declared here' : coveredAlone(composition)}, but ${outside}.`,
        refused: hasProject(composition)
          ? NOT_REFUSED_OVER_THIS
          : composition.installedAppsAlone?.studioObjects === true
          ? WOULD_NOT_RECORD
          : composition.installedAppsAlone?.unread != null
            ? '--apply is refused while the tables of this database cannot be listed.'
            : '--apply is refused until every table that holds rows is declared here.',
      };
}

/**
 * [#46124] The error of a verified run's `--apply`, and the `incomplete` member
 * of the `--json` documents, where the installed apps were composed with no
 * project beside them and the database holds rows none of them declares.
 */
export const TABLES_NOT_DECLARED = 'tables_not_declared';

/** What a dry run says where the run names what it did not examine, and its gate still opens. */
const NOT_REFUSED_OVER_THIS = '--apply is not refused over this, and records the verified run.';

/** What a dry run says of an `--apply` whose gate {@link dataInUseUnseen} closes. */
const WOULD_NOT_RECORD = '--apply would do the rest, record NO verified run and end with a failure.';

const hasInstalledPackages = (composition: ReadComposition): boolean => {
  const reading = installedPackagesOf(composition);
  return reading !== null && reading.read.length + reading.notRead.length > 0;
};

/**
 * Those of {@link refusedOver} that a verified run's `--apply` is refused over:
 * all of them, except where {@link InstalledAppsAlone.studioObjects} keeps that
 * run open. A record that cannot be read at all is refused over there too. With a
 * project nothing keeps it open: the boot that decides before writing measures none.
 */
function verifiedRunRefusedOver(composition: ReadComposition): InstalledPackageNotRead[] {
  const alone = composition.installedAppsAlone;
  return refusedOver(composition)
    .filter((pkg) => hasProject(composition) || alone?.studioObjects !== true || alone.brokenRecords.includes(pkg.file));
}

/** What an installs-only boot covers, as its answers name it. */
function coveredAlone(composition: ReadComposition): string {
  const studio = composition.installedAppsAlone?.studioObjects === true ? 'the objects made in Studio' : null;
  if (studio === null) return 'the installed apps';
  return installedPackagesOf(composition)?.read.length ? `the installed apps and ${studio}` : studio;
}

/**
 * [#46275] The data in use that a verified run did not see, as a sentence that
 * says so and what to do, or `null` when there is none: the run does the rest,
 * its gate does not pass, and it ends with a failure. An object whose datasource
 * could not be connected is such data, where the command checks a field of it
 * and its datasource is not declared external ({@link withExternalApart}). Without a project so is an app that could
 * not be read and a table that nothing declares: that may be a project's own
 * data, seen from a wrong directory. With a project such a table is a leftover
 * ({@link verifiedRunRecordedOver}).
 *
 * `null` too where the full `--apply` is refused before it writes
 * ({@link verifiedRunRefusal}): that refusal is its answer.
 */
export function dataInUseUnseen(composition: ReadComposition): string | null {
  if (verifiedRunRefusal(composition, '', null, '') !== null) return null;
  const notRead = refusedOver(composition);
  const unreached = objectsUnreached(composition);
  const outside = hasProject(composition) ? null : tablesOutside(composition);
  const gaps = [
    ...(notRead.length > 0 ? [`${notRead.length} installed package(s) could not be read (${namesOf(notRead)})`] : []),
    ...(unreached === null ? [] : [unreached]),
    ...(outside === null ? [] : [outside]),
  ];
  if (gaps.length === 0) return null;
  const next = [
    ...(notRead.length > 0 ? ['Install a version of each package that this release loads.'] : []),
    ...(outside === null ? [] : [waysOut(composition)]),
    // Last: what it says of a datasource made in Setup is no step to take before the next run.
    ...(unreached === null ? ['Then run this again.'] : [reachTheDatasources(composition, ' Then run this again.')]),
  ];
  const { installedAppsAlone: alone } = composition;
  if (alone?.outOfReach.some(({ datasource }) => alone.madeInSetup?.includes(datasource) || alone.setupNotConnected?.has(datasource))) {
    next.push("Where another system owns such a database, its stored definition has to say so: schemaMode 'external'.");
  }
  return `${gaps.join(', and ')}. They were NOT examined, so this is no verified run. ${next.join(' ')}`;
}

/**
 * [#46275] How an `--apply` that recorded a verified run closes when it left
 * something out that does not close the gate, or `null` when there is nothing: in
 * a project, rows in a table that nothing declares. `recorded` says what was recorded.
 */
export function verifiedRunRecordedOver(composition: ReadComposition, recorded: string): string | null {
  const outside = hasProject(composition) ? tablesOutside(composition) : null;
  return outside === null ? null : `${recorded} But ${outside}. ${waysOut(composition)}`;
}

/** `undeclaredTables`, `objectsOutOfReach` and `externalObjects` of a `--json` document: each where the run left some unexamined ({@link InstalledAppsAlone}). */
export function unexaminedFields({ installedAppsAlone: alone }: ReadComposition): {
  undeclaredTables?: readonly string[];
  objectsOutOfReach?: readonly ObjectOutOfReach[];
  externalObjects?: readonly ObjectOutOfReach[];
} {
  return {
    ...(alone !== undefined && alone.undeclared.length > 0 ? { undeclaredTables: alone.undeclared } : {}),
    ...(alone !== undefined && alone.outOfReach.length > 0 ? { objectsOutOfReach: alone.outOfReach } : {}),
    ...(alone?.external?.length ? { externalObjects: alone.external } : {}),
  };
}

/**
 * What an operator does about {@link InstalledAppsAlone.outOfReach}, and `then`.
 * About a datasource made in Setup there is nothing to do on a boot that connects
 * none. On one that does ([#47949]) each is named with the reason it gave.
 */
function reachTheDatasources({ installedAppsAlone: alone }: ReadComposition, then = ''): string {
  const kept = (alone?.outOfReach ?? []).map(({ datasource }) => datasource);
  const inSetup = new Set((alone?.madeInSetup ?? []).filter((name) => kept.includes(name)));
  const why = [...alone?.setupNotConnected ?? []].filter(([name]) => kept.includes(name)).map(([name, reason]) => `'${name}' (${reason.replace(/\.$/, '')})`);
  const tried = why.length === 0 ? '' : ` Made in Setup, and not connected here: ${why.join(', ')}.`;
  const reach = (which: string): string => `Make each ${which}datasource named here reachable from where this runs.${tried}${then}`;
  if (inSetup.size === 0) return reach('');
  const named = [...inSetup].map((name) => `'${name}'`).join(', ');
  const setup = `Made in Setup: ${named}. This command does not connect a datasource made in Setup, even when its database is up, so what it `
    + 'holds is not examined here, and no verified run can vouch for it.';
  return kept.every((name) => inSetup.has(name)) ? setup : `${reach('other ')} ${setup}`;
}

/**
 * The objects of {@link InstalledAppsAlone.outOfReach}, as an answer names them,
 * or `null` when there is none. `among` keeps those a run narrowed with
 * `--object` named.
 */
export function objectsUnreached(composition: ReadComposition, among?: readonly string[]): string | null {
  const { installedAppsAlone: alone } = composition;
  const objects = (alone?.outOfReach ?? []).filter(({ object }) => among === undefined || among.includes(object));
  return objects.length === 0
    ? null
    : `${objects.length} object(s)${hasProject(composition) || alone?.studioObjects ? '' : ' of the installed apps'} are kept in a datasource that could not be connected here (${shownOf(objects)})`;
}

/**
 * What a recorded run allows for the objects of {@link InstalledAppsAlone.external}
 * with a file field, or nothing when there is none. The sweep that deletes the
 * bytes of released files reads the flag and the recorded owners. A row written
 * through the server owns a file it names by its id; an id the other system wrote,
 * or a value in an older form, has no owner, and no run here converts it. Said in
 * the dry run too, so that it is read before anything is recorded.
 */
function filesOfExternal({ installedAppsAlone: alone }: ReadComposition): string {
  const names = alone?.externalWithFiles ?? [];
  if (names.length === 0) return '';
  return ` With a file field: ${names.slice(0, 10).join(', ')}${names.length > 10 ? ` and ${names.length - 10} more` : ''}. `
    + 'A file of this platform that only such a row names, by an id the other system wrote or in an older form (a URL or inline metadata), '
    + 'is not counted as in use: its bytes can be deleted once the last record of this platform lets it go. '
    + 'Before --apply, keep a copy of such a file. Where this server is allowed to write to that object, you can write the value again as the id of a stored file instead.';
}

/** The objects of {@link InstalledAppsAlone.external}, as an answer names them, or `null` when there is none. */
function externalObjects({ installedAppsAlone: alone }: ReadComposition, among?: readonly string[]): string | null {
  const objects = (alone?.external ?? []).filter(({ object }) => among === undefined || among.includes(object));
  return objects.length === 0
    ? null
    : `${objects.length} object(s) are kept in an external datasource, which this command never connects (${shownOf(objects)})`;
}

/** The names of {@link InstalledAppsAlone.external}, for the details a verified run stores: it does not vouch for them. */
export const externalNames = ({ installedAppsAlone: alone }: ReadComposition): string[] => (alone?.external ?? []).map(({ object }) => object);

/** Both of those among the objects a run narrowed with `--object` named, or `null` when it read every one. */
export function namedNotRead(composition: ReadComposition, among: readonly string[] | undefined): string | null {
  return [objectsUnreached(composition, among), externalObjects(composition, among)].filter((gap) => gap !== null).join(', and ') || null;
}

/** The first ten objects, each with its package and datasource. */
function shownOf(objects: readonly ObjectOutOfReach[]): string {
  const shown = objects.slice(0, 10).map(({ object, package: app, datasource }) => `${object} of ${app} in '${datasource}'`).join(', ');
  return `${shown}${objects.length > 10 ? ` and ${objects.length - 10} more` : ''}`;
}

/**
 * {@link objectsUnreached} among the objects a `value-shapes` run covers, in a
 * project: every such run fails over them, a narrowed one too, as it did when
 * the scan asked for each and could not read it.
 */
export const unreachedInProject = (composition: ReadComposition, among?: readonly string[]): string | null =>
  hasProject(composition) ? objectsUnreached(composition, among) : null;

/**
 * The engine a verified run walks, without {@link InstalledAppsAlone.outOfReach} and {@link InstalledAppsAlone.external}:
 * asked for such an object, the engine fails, and `files-to-references` passes
 * over an object it cannot read without a word. A walk over every object
 * leaves them out; one that names such an object finds no row. The run's answer
 * names them.
 */
export function engineWithinReach<E extends object>(engine: E, { installedAppsAlone: alone }: ReadComposition): E {
  const out = new Set([...(alone?.outOfReach ?? []), ...(alone?.external ?? [])].map(({ object }) => object));
  if (out.size === 0) return engine;
  return new Proxy(engine, {
    get(target, key): unknown {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function') return member;
      if (key === 'getConfigs') {
        return () => Object.fromEntries(Object.entries(member.call(target) as object).filter(([name]) => !out.has(name)));
      }
      if (key === 'find') {
        return (object: string, ...rest: unknown[]) => (out.has(object) ? Promise.resolve([]) : member.call(target, object, ...rest));
      }
      return member.bind(target);
    },
  });
}

/** What an operator does about them, the safest first. Which one applies is not recorded in the database. */
const WAYS_OUT_OF_UNDECLARED_TABLES = 'If this deployment has a project, run this from the project\'s root. If an app that has since been '
  + 'uninstalled left the tables, install it again for this run. Only if their data is no longer needed, back the tables up and remove them.';

/** The same in a project: the run is recorded, and whose table it is, nothing here can tell. */
const WHOSE_TABLES_IS_NOT_KNOWN = 'They were NOT examined. This run cannot know whether an app since uninstalled left them, or whether they belong '
  + 'to another app on this database, to a plugin this command does not load or to other software. To have such a table checked, '
  + 'install its app again and run this again.';

/** {@link WAYS_OUT_OF_UNDECLARED_TABLES}, or what is left to say in a project, or when the tables could not even be listed. */
function waysOut(composition: ReadComposition): string {
  const unread = composition.installedAppsAlone?.unread != null;
  if (hasProject(composition)) return unread ? 'Every table that is declared here was examined.' : WHOSE_TABLES_IS_NOT_KNOWN;
  return unread ? 'If this deployment has a project, run this from the project\'s root.' : WAYS_OUT_OF_UNDECLARED_TABLES;
}

/** The tables a boot leaves out of its answer ({@link InstalledAppsAlone}), or `null` when nothing. */
function tablesOutside({ installedAppsAlone: alone }: ReadComposition): string | null {
  if (alone === undefined) return null;
  if (alone.unread !== null) return `the tables of this database could not be listed (${alone.unread.replace(/\.$/, '')}), so any that nothing here declares are not known`;
  if (alone.undeclared.length === 0) return null;
  const shown = alone.undeclared.slice(0, 10).join(', ');
  const more = alone.undeclared.length > 10 ? ` and ${alone.undeclared.length - 10} more` : '';
  return `${alone.undeclared.length} table(s) of this database hold rows and are declared by nothing here (${shown}${more})`;
}

/**
 * [#46124] Refuse a run that loaded no app object, and say what is missing on
 * THIS deployment. Its answer would be about nothing, and an empty walk reads
 * as a clean one. "Run os build" is the way out only where there is a project.
 */
export function refuseWithoutAppObjects(composition: ReadComposition, loaded: readonly string[], work: 'walk' | 'scan'): void {
  if (loaded.some((name) => !name.startsWith('sys_'))) return;
  const reading = installedPackagesOf(composition);
  const notRead = refusedOver(composition);
  const unread = notRead.length === 0
    ? ''
    : ` ${notRead.length} installed package(s) could not be read (${namesOf(notRead)}): install a version of each that this release loads.`;
  let why: string;
  if (composition.hostConfigPath && composition.hostConfigLoaded === false) {
    why = `The host config ${composition.hostConfigPath} could not be loaded: fix it, then re-run.`;
  } else if (composition.servedBoot?.reason === 'nothing-to-compose') {
    const found = reading === null || notRead.length > 0
      ? ''
      : reading.read.length === 0 ? `, and no app is installed in ${reading.readFrom ?? reading.ledger}` : ', and no app installed here declares an object';
    why = `${NO_PROJECT_HERE}${found}.${unread} If this deployment has a project, run "os build" in the project's root and re-run from there. `
      + 'If it consists of installed apps, re-run with the OS_HOME it runs with (`os start` prints it as Home).';
  } else {
    why = `Neither the project here nor an installed app declares one.${unread} If the compiled artifact is missing or out of date, run `
      + '"os build" in the project\'s root (the migration reads dist/objectstack.json), then re-run.';
  }
  throw new Error(`No app objects are loaded, so the ${work} would examine nothing. ${why}`);
}

/**
 * The boot options of a data command that rewrites rows, over a composition
 * that reads the installed apps. Both modes boot with the schema DDL held
 * back. A dry run boots read-only besides. An `--apply` run flushes the DDL
 * before it writes
 * ({@link flushBeforeWriting}), as `os migrate apply` does: an installed app's
 * objects are registered on `kernel:ready`, after a plain boot's sync, and
 * only a boot that holds its DDL back binds them to their driver
 * (`measureComposedCoverage`). Unbound, their JSON columns read back as the
 * stored text, so an empty list stored as `'[]'` was not found.
 *
 * On a transport that cannot hold DDL back both modes skip the sync, and each
 * object is still bound, but this boot creates no table or column
 * ({@link REWRITE_SKIPPED_SCHEMA_SYNC_NOTE}). Only an `--apply` that rewrites
 * rows of a sealed object syncs the tables it writes, under the seal lock
 * (`syncRewrittenTables`, `./redaction-seal-boot.ts`). [#47248] ⛔ Never one mode alone: a
 * dry run that is refused where `--apply` runs leaves a write whose counts
 * nobody could read first. The skipped sync sends no DDL and none of the
 * in-place datetime rewrites of a remote sync, so the dry run writes nothing.
 * It has no held-back work to read either (`pendingSchemaWork` is empty,
 * `tableAbsent` measures nothing): a read of a missing table or of a filter on
 * a missing column fails there as it does under `--apply`.
 */
export function rewritingBoot(apply: boolean): {
  deferSchemaDdl: true;
  readOnlyProbe?: true;
  deferredDdlUnsupported: 'skip-schema-sync';
} {
  return { deferSchemaDdl: true, deferredDdlUnsupported: 'skip-schema-sync', ...(apply ? {} : { readOnlyProbe: true }) };
}

/**
 * What the start of a run booted by {@link rewritingBoot} did NOT do, a dry run's
 * and an `--apply` run's alike, when the primary's transport cannot hold DDL back (the
 * Turso REMOTE transport): its boot skipped schema sync
 * (`SchemaStack.schemaSync` `'skipped'`), so no table or column of that database
 * was created or looked for. {@link flushBeforeWriting} runs only what a declared
 * datasource beside it held back. The one exception
 * comes later and says so itself: an `--apply` that rewrites rows of a sealed
 * object first brings those tables and the one of the amendments up to date
 * (`skippedSyncOfSealedRewrite`). Printed
 * right after the boot, before any work, so a run whose walk then fails (a
 * declared column the database lacks) says it too; every `--json` document of
 * such a run, the error included, carries the same fact as
 * `schemaSync: 'skipped'` ({@link skippedSchemaSyncField}), as `os migrate plan`
 * and `apply` do.
 */
export const REWRITE_SKIPPED_SCHEMA_SYNC_NOTE =
  'Schema sync was SKIPPED: this database\'s transport (the Turso REMOTE transport) cannot hold schema DDL back, '
  + 'so the start of this run created no table or column in this database, and lists none of it that is missing. Only an '
  + '--apply that rewrites rows of a sealed object first brings the table of that object and the one of the amendments up '
  + 'to date, and says so. If the database lacks one that this release declares, this run ends with an error, or its answer about that table is not to be relied on. On '
  + 'this transport the serving boot (os serve / os start) creates it: start the deployment on this release, then '
  + 'run this command, first without --apply.';

/** `{ schemaSync: 'skipped' }` for a boot that skipped schema sync, else nothing ({@link REWRITE_SKIPPED_SCHEMA_SYNC_NOTE}). */
export function skippedSchemaSyncField(stack: { schemaSync?: string }): { schemaSync?: 'skipped' } {
  return stack.schemaSync === 'skipped' ? { schemaSync: 'skipped' } : {};
}

/** What a refusal after an `--apply` boot reads of its stack. */
export interface BootedSchema {
  schemaSync?: string;
  pendingSchemaWork?: readonly unknown[];
}

/**
 * Whether the start of an `--apply` run may have created tables or columns
 * ({@link flushBeforeWriting}). A skipped sync concerns the primary alone: a
 * declared datasource beside it holds its DDL back, and that is run.
 */
export function mayHaveCreatedTables(booted: BootedSchema): boolean {
  return booted.schemaSync !== 'skipped' || (booted.pendingSchemaWork?.length ?? 0) > 0;
}

/**
 * Run the schema work a {@link rewritingBoot} held back, on an `--apply` run,
 * before the first row is written: the missing tables and columns a plain
 * boot would have created. The stack is shut down when it fails.
 */
export async function flushBeforeWriting<S extends { flushSchemaDdl(): Promise<unknown>; shutdown(): Promise<void> }>(
  stack: S,
  apply: boolean,
): Promise<S> {
  if (!apply) return stack;
  try {
    await stack.flushSchemaDdl();
  } catch (error) {
    await stack.shutdown();
    throw error;
  }
  return stack;
}

/**
 * A clean line of a report body that `@objectstack/objectql` formats: a check
 * mark, then what was not found, then "— nothing to backfill." (or "…to
 * recompute."), as `formatSummaryBackfillReport` and
 * `formatStoredExpressionBackfillReport` write it.
 */
const CLEAN_ANSWER = /^✓ .* — nothing to [a-z]+\.$/;

/**
 * A report body without its clean line while the run is incomplete
 * ({@link verifiedRunIncomplete}): that line answers for the whole deployment,
 * and the incomplete answer the command closes on takes its place. Every other
 * line, and the whole body of a complete run, is kept as it is.
 */
export function withoutCleanAnswer(lines: readonly string[], incomplete: object | null): string[] {
  return incomplete === null ? [...lines] : lines.filter((line) => !CLEAN_ANSWER.test(line));
}

/**
 * [#44990] Say on each destructive entry of a drift report that `os migrate
 * apply` refuses it for now, in the place of a driver's own apply limit: the
 * column may be one the unread package uses, so no line may name the command
 * that drops it.
 */
export function limitDestructiveWhileUnread<D extends { category: string }>(
  limits: Map<D, string>,
  drift: readonly D[],
  composition: ReadComposition,
): void {
  if (refusedOver(composition).length === 0) return;
  for (const entry of drift) {
    if (entry.category !== 'destructive' || limits.has(entry)) continue;
    limits.set(entry, '"os migrate apply" refuses destructive changes while an installed package could not be read (named above): '
      + 'the package may declare what this finding misses.');
  }
}

/**
 * [#45748] Refuse the `--object` of a command that walks one object, before
 * any row is read, when this boot cannot read that object as the served
 * deployment does, and say why.
 *
 * A name the boot does not declare is refused as {@link refuseUndeclaredObjects}
 * refuses it. While an installed app could not be read, or the host config that
 * says which apps are installed could not be loaded (`unloadable`,
 * `describeUnloadableHostConfig`), the name may be one of those apps' objects,
 * so the refusal says so and names what was not read. An installed app's
 * object kept in a datasource this boot cannot connect is refused too
 * ({@link unavailableDatasource}): the engine would read the primary database
 * in its place, and its answer would be about rows that are not the object's.
 */
export function refuseObjectOutOfReach(
  kernel: unknown,
  composition: ReadComposition,
  unloadable: string | null,
  object: string,
  declared: Iterable<string>,
): void {
  try {
    refuseUndeclaredObjects([object], declared);
  } catch (error) {
    const notRead = refusedOver(composition);
    const why = unloadable !== null
      ? `The host config ${composition.hostConfigPath} could not be loaded, so which apps are installed on this `
        + 'deployment, and which objects they declare, is not known here: fix the config, then run this again.'
      : notRead.length > 0
        ? `${notRead.length} installed package(s) could not be read (${namesOf(notRead)}), and the object may be one `
          + 'of theirs: install a version of each that this release loads, then run this again.'
        : null;
    if (why !== null && error instanceof Error) error.message = `${error.message} ${why}`;
    throw error;
  }
  const unavailable = unavailableDatasource(kernel, object);
  if (unavailable !== null) {
    throw new Error(
      `${object} of the installed app ${unavailable.package} is kept in the datasource '${unavailable.datasource}', which `
      + 'could not be connected here, so nothing was read: the walk would have read the primary database in its place. '
      + 'Make that datasource reachable from where this runs, then run this again.',
    );
  }
}

/** The parts of a booted stack this reads. */
export interface PackageKnowingStack {
  readonly kernel: { getService(name: string): unknown };
  readonly driver?: unknown;
}

/** The package a binding stands for: the base of a customization package, or the package itself. */
export const bindingOwner = (packageId: string): string => customizationBasePackageId(packageId) ?? packageId;

/** Scopes of a package that somebody else delivers (`READ_ONLY_PACKAGE_SCOPES`, `@objectstack/metadata-protocol`). */
const DELIVERED_SCOPES: readonly unknown[] = ['system', 'cloud'];

/**
 * Those of `ids` that `sys_packages` holds as written on this environment. A
 * table that is absent names none. [#47352] Nor does one that cannot be read,
 * and the run then says why, on stderr: its packages count as not known, which
 * keeps a row and never loses one.
 *
 * Asked through the driver's `execute()`, the seam the table sweep asks
 * (`resolvePlannedDriverExec`) and every SQL driver answers. ⛔ Never through
 * `getKnex()`: the Turso REMOTE face has the method and refuses it (#47325).
 */
async function packagesWrittenHere(driver: unknown, ids: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const { resolvePlannedDriverExec } = await import('./unmanaged-tables.js');
  const { normalizeRows } = await import('@objectstack/metadata-protocol');
  try {
    // Asked first: an `execute()` the database refuses is logged by the driver, and an absent table is no fault.
    const columns = await (driver as { listPhysicalColumns?: (table: string) => Promise<string[]> } | undefined)?.listPhysicalColumns?.('sys_packages');
    if (columns?.length === 0) return out;
    const select = `SELECT id, manifest FROM sys_packages WHERE id IN (${ids.map(() => '?').join(', ')})`;
    for (const { id, manifest } of normalizeRows(await resolvePlannedDriverExec(driver)?.(select, [...ids]))) {
      const body = (typeof manifest === 'string' ? JSON.parse(manifest) : manifest) as { scope?: unknown } | null;
      if (typeof id === 'string' && !DELIVERED_SCOPES.includes(body?.scope)) out.add(id);
    }
  } catch (error) {
    if (!isMissingTableError(error, 'sys_packages')) {
      printWarningToStderr('The table sys_packages could not be read, so a package made in Studio may count as not known here: '
        + operatorFacingErrorText(error));
    }
  }
  return out;
}

/**
 * [#44990] The bindings among `packageIds` whose package ({@link bindingOwner})
 * this boot knows nothing of, asked while an installed package could not be read:
 * such a row may be that package's, and what the package declares decides what a
 * migration does with it.
 *
 * A package is known when the registry holds it, or when `sys_packages` holds it
 * as one written on this environment: the `os migrate` boots do not load that
 * table, and a row of a package made in Studio waits for no installed app. A
 * customization package is known by its base alone, since its own record says
 * nothing of whether the base could be read.
 */
export async function packagesNotKnownHere(stack: PackageKnowingStack, packageIds: Iterable<string>): Promise<Set<string>> {
  const registry = (stack.kernel.getService('objectql') as { registry?: { getPackage?: (id: string) => unknown } } | undefined)?.registry;
  const unregistered = [...new Set(packageIds)].filter((id) => !registry?.getPackage?.(bindingOwner(id)));
  if (unregistered.length === 0) return new Set();
  const written = await packagesWrittenHere(stack.driver, [...new Set(unregistered.map(bindingOwner))]);
  return new Set(unregistered.filter((id) => !written.has(bindingOwner(id))));
}
