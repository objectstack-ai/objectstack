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
 * stays `null`, which every face says is NOT covered, never "none".
 */

import chalk from 'chalk';
import type { InstalledPackageNotRead, InstalledPackagesReading } from '@objectstack/cloud-connection';
import { printInfo, printWarning } from './format.js';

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
  const isRuntimeHostKernel = plugins.some((p) => {
    const plugin = p as { name?: unknown; constructor?: { name?: string } } | null;
    return plugin?.name === 'com.objectstack.runtime.objectos-environment'
      || plugin?.constructor?.name === 'ObjectOSEnvironmentPlugin';
  });
  // Imported here, not at the top: `serve` reaches this module's neighbours.
  const { default: Serve } = await import('../commands/serve.js');
  const marketplaceUrl = resolveCloudUrl();
  const wiring = Serve.planMarketplaceWiring({ isRuntimeHostKernel, marketplaceUrl, plugins });
  if (!wiring.cloudInstallLocal && !wiring.offlineInstallLocal) return null;
  return new MarketplaceInstallLocalPlugin({ controlPlaneUrl: marketplaceUrl || Serve.OFFLINE_CONTROL_PLANE });
}

/**
 * [#44990] The ledger as a run that composes NOTHING reads it: a directory with
 * neither a config nor a compiled artifact holds no deployment to register an
 * installed package on, so each record there is named as not read. The run then
 * says it looked at none of them, never that there is nothing to do.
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
        message: 'this directory has no objectstack.config.ts and no compiled artifact, so no deployment was composed to '
          + 'load it on; run this from the project root',
      })),
    ],
  };
}

/** Build the probe over the plugins this boot composes. */
export async function createInstalledPackagesProbe(composed: readonly unknown[]): Promise<InstalledPackagesProbe> {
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
      start: async (ctx: { hook: (name: string, handler: () => Promise<void>) => void }): Promise<void> => {
        ctx.hook('kernel:ready', async () => { reading = await door.registerInstalledPackagesForReading!(ctx); });
      },
    },
    get reading(): InstalledPackagesReading | null { return reading; },
  };
}

/** One installed package that was not read, as an operator reads it. */
export function describeInstalledPackageNotRead(pkg: InstalledPackageNotRead, ledger: string): string {
  const who = pkg.id === null ? `The install record ${pkg.file} (in ${ledger})` : `The installed package ${pkg.id}${pkg.version ? `@${pkg.version}` : ''}`;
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
export function describeInstalledPackagesRead({ ledger, read, notRead }: InstalledPackagesReading): string {
  if (read.length === 0 && notRead.length === 0) {
    return `Installed packages: none found in ${ledger}. If packages are installed on this deployment, run this again `
      + 'with the OS_HOME it runs with (`os start` prints it as Home).';
  }
  const named = read.map(({ id, version }) => `${id}@${version}`).join(', ');
  return `Installed packages: ${read.length} read from ${ledger}${named ? ` (${named})` : ''}`;
}

/** What {@link installedPackagesOf} reads: a booted stack's composition. */
type ReadComposition = { readonly installedPackages?: { readonly reading: InstalledPackagesReading | null } };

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
    return {
      read: 'Installed packages: NOT covered. This composition has no install door of its own to read them through, so no '
        + 'install record was looked at, and whether packages are installed on this deployment is not known here.',
      unread: [],
    };
  }
  return {
    read: describeInstalledPackagesRead(reading),
    unread: reading.notRead.map((pkg) => `${describeInstalledPackageNotRead(pkg, reading.ledger)} ${missing}`),
  };
}

/** Print {@link describeInstalledPackages}. */
export function printInstalledPackages(composition: ReadComposition, missing: string): void {
  const { read, unread } = describeInstalledPackages(composition, missing);
  printInfo(read);
  if (unread.length === 0) return;
  printWarning(`${unread.length} installed package(s) could not be read, so this answer is INCOMPLETE:`);
  for (const line of unread) console.log(chalk.yellow(`      • ${line}`));
}

/** The end of an answer that would say "nothing to do" had every installed package been read. */
export function incompleteAnswer(composition: ReadComposition, found: string): string | null {
  const unread = unreadInstalledPackages(composition);
  return unread === 0 ? null : `${found} in what could be read, but ${unread} installed package(s) could not be read (named above).`;
}
