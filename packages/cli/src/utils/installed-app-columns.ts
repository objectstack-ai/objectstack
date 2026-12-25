// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44990] The leftover columns of an INSTALLED app's own tables, which `os
 * migrate plan` lists and `os migrate apply` never drops, `--allow-destructive`
 * included.
 *
 * An app installed on a deployment (`os package install`, Setup) is somebody
 * else's code: the operator running the upgrade cannot read from its metadata
 * what an old column of it held, and after a package was rolled back the newer
 * version's columns read as leftovers while they hold fresh data. The install
 * door's own schema sync only adds. A column the app itself declares narrower or
 * NOT NULL is a decision the app made, and stays an ordinary plan entry.
 *
 * ⚠️ {@link isLeftoverOfInstalledApp} is the one place this is decided. Both
 * commands and `unmapped-columns` ask it, so letting an operator drop these
 * columns is a change here and nowhere else.
 *
 * Out of reach: a column an app once added to ANOTHER app's table. Nothing
 * records who added it, so it stays the leftover of the table's owner.
 */

import chalk from 'chalk';
import { StorageNameMapping } from '@objectstack/spec/system';
import { printInfo } from './format.js';
import { installedPackagesOf } from './installed-packages-reading.js';
import type { SchemaStack, SqlDriverLike } from './schema-migrate.js';
import { rotationBaseOf } from './unmanaged-tables.js';

type DriftEntry = Awaited<ReturnType<SqlDriverLike['detectManagedDrift']>>[number];

/** The installed app that owns a table. */
export interface InstalledTableOwner {
  package: string;
  version: string | null;
}

/** One leftover column that is kept: the `keptInstalledColumns` member of the `--json` documents. */
export interface KeptInstalledColumn extends InstalledTableOwner {
  table: string;
  column: string;
}

type OwnerRegistry = {
  getPackage?: (id: string) => { source?: unknown; manifest?: { version?: unknown } } | undefined;
};

/** Every table an installed app declares, by its physical name. A table another app only extends is its owner's. */
export function installedAppTables(
  stack: Pick<SchemaStack, 'allObjects' | 'kernel' | 'composition'>,
): ReadonlyMap<string, InstalledTableOwner> {
  if ((installedPackagesOf(stack.composition)?.read.length ?? 0) === 0) return new Map();
  const kernel = stack.kernel as { getService?: (name: string) => unknown };
  const registry = (kernel.getService?.call(kernel, 'objectql') as { registry?: OwnerRegistry } | undefined)?.registry;
  const tables = new Map<string, InstalledTableOwner>();
  for (const object of stack.allObjects() as Array<{ name?: unknown; _packageId?: unknown } | null>) {
    if (typeof object?.name !== 'string' || typeof object._packageId !== 'string') continue;
    const owner = registry?.getPackage?.(object._packageId);
    // The registry's own word for a package the install door registered.
    if (owner?.source !== 'marketplace') continue;
    const version = owner.manifest?.version;
    tables.set(StorageNameMapping.resolveTableName({ name: object.name }), {
      package: object._packageId,
      version: typeof version === 'string' ? version : null,
    });
  }
  return tables;
}

/** The installed app this drift entry's column is a leftover of, or `undefined` when the entry is ordinary drift. */
export function isLeftoverOfInstalledApp(
  entry: DriftEntry,
  tables: ReadonlyMap<string, InstalledTableOwner>,
): InstalledTableOwner | undefined {
  if (entry.op.type !== 'drop_column') return undefined;
  return tables.get(rotationBaseOf(entry.table) ?? entry.table);
}

/** Take the kept columns out of a drift reading: what is left is what `plan` proposes and `apply` may apply. */
export function keepInstalledAppColumns(
  stack: Pick<SchemaStack, 'allObjects' | 'kernel' | 'composition'>,
  found: readonly DriftEntry[],
): { drift: DriftEntry[]; kept: KeptInstalledColumn[] } {
  const tables = installedAppTables(stack);
  const drift: DriftEntry[] = [];
  const kept: KeptInstalledColumn[] = [];
  for (const entry of found) {
    const owner = isLeftoverOfInstalledApp(entry, tables);
    if (owner === undefined) drift.push(entry);
    else kept.push({ table: entry.table, column: entry.column!, ...owner });
  }
  return { drift, kept };
}

const ownerText = (owner: InstalledTableOwner): string => `${owner.package}${owner.version ? `@${owner.version}` : ''}`;

/** Why the leftover columns of this installed app's table are not dropped. */
export function describeKeptTable(owner: InstalledTableOwner): string {
  return `The table belongs to the installed app ${ownerText(owner)}, so "os migrate apply" keeps these columns, `
    + 'with --allow-destructive too.';
}

/** Print the kept columns, each with its app. Nothing to print when there is none. */
export function printKeptInstalledColumns(kept: readonly KeptInstalledColumn[]): void {
  if (kept.length === 0) return;
  printInfo(
    `${kept.length} leftover column(s) in the tables of installed apps are KEPT: no metadata declares them any more, and `
    + '"os migrate apply" does not drop them, with --allow-destructive either:',
  );
  for (const column of kept) console.log(chalk.dim(`      • ${column.table}.${column.column} (${ownerText(column)})`));
  console.log('');
}
