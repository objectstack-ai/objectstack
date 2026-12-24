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
 * (`registerInstalledPackagesForReading`, `@objectstack/cloud-connection`). A
 * composition without a door (a runtime host kernel) serves no ledger either:
 * {@link InstalledPackagesProbe.reading} stays `null`.
 */

import type { InstalledPackageNotRead, InstalledPackagesReading } from '@objectstack/cloud-connection';

export interface InstalledPackagesProbe {
  /** Compose this last: it reads the ledger on `kernel:ready`. `null` when no door is composed. */
  readonly plugin: unknown;
  /** What the boot registered and what it could not; `null` before the boot, and without a door. */
  readonly reading: InstalledPackagesReading | null;
}

type InstallDoor = { registerInstalledPackagesForReading?: (ctx: unknown) => Promise<InstalledPackagesReading> };

/** Build the probe over the plugins this boot composes. */
export async function createInstalledPackagesProbe(composed: readonly unknown[]): Promise<InstalledPackagesProbe> {
  // Imported here, not at the top: `serve` reaches this module's neighbours.
  const { default: Serve } = await import('../commands/serve.js');
  // The last one, as the kernel keeps the last plugin registered under a name.
  const door = [...composed].reverse()
    .find((p) => Serve.providesCapability([p], Serve.INSTALL_LOCAL_IDENTITIES)) as InstallDoor | undefined;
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
