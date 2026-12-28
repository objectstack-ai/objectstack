// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44990] The columns of INSTALLED apps that `os migrate plan` lists and `os
 * migrate apply` never drops, `--allow-destructive` included. Two kinds.
 *
 * ## A leftover column of the app's own table (`reason: 'leftover'`)
 *
 * An app installed on a deployment (`os package install`, Setup) is somebody
 * else's code: the operator running the upgrade cannot read from its metadata
 * what an old column of it held, and after a package was rolled back the newer
 * version's columns read as leftovers while they hold fresh data. The install
 * door's own schema sync only adds. A column the app itself declares narrower or
 * NOT NULL is a decision the app made, and stays an ordinary plan entry.
 *
 * ⚠️ {@link isLeftoverOfInstalledApp} is the one place that is decided. Both
 * commands and `unmapped-columns` ask it, so letting an operator drop these
 * columns is a change here and nowhere else.
 *
 * Out of reach: a column an app once added to ANOTHER app's table. Nothing
 * records who added it, so it stays the leftover of the table's owner.
 *
 * ## A field of an app this run did not register (`reason: 'app_not_read'`)
 *
 * The app is installed and this release does not load it, or the run composed
 * no deployment at all, so a field it adds to another table reads as orphaned
 * while it holds live data. Its install record says which fields those are
 * ({@link columnsRecordedByUnreadApps}). A record that cannot be parsed says
 * nothing: that app is only named.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

/** One column that is kept: the `keptInstalledColumns` member of the `--json` documents. */
export interface KeptInstalledColumn extends InstalledTableOwner {
  table: string;
  column: string;
  /** `leftover`: its app no longer declares it. `app_not_read`: its app declares it and was not read by this run. */
  reason: 'leftover' | 'app_not_read';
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

const listOf = (value: unknown): any[] => (Array.isArray(value) ? value : []);

/**
 * The columns that the installed apps this run did not register add to other
 * tables, by table and column, read off their install records as they stand:
 * this release may not be able to convert them.
 */
export function columnsRecordedByUnreadApps(
  composition: Pick<SchemaStack, 'composition'>['composition'],
): ReadonlyMap<string, ReadonlyMap<string, InstalledTableOwner>> {
  const reading = installedPackagesOf(composition);
  const tables = new Map<string, Map<string, InstalledTableOwner>>();
  for (const { file, id, version } of reading?.notRead ?? []) {
    if (id === null) continue;
    let body: any;
    try { body = JSON.parse(readFileSync(join(reading!.ledger, file), 'utf8'))?.manifest; } catch { continue; }
    // A flat body, one that nests its manifest, and a bundle of packages.
    const bodies = [body, body?.manifest, ...listOf(body?.packages).map((p) => p?.manifest)];
    for (const extension of bodies.flatMap((b) => listOf(b?.objectExtensions))) {
      if (typeof extension?.extend !== 'string' || !extension.fields || typeof extension.fields !== 'object') continue;
      const table = StorageNameMapping.resolveTableName({ name: extension.extend });
      const columns = tables.get(table) ?? new Map<string, InstalledTableOwner>();
      // The key is the column, whatever `name` the field carries. An earlier key
      // (`renamedFrom`) holds the values until the app's own sync has carried them.
      for (const [key, field] of Object.entries<any>(extension.fields)) {
        for (const column of [key, ...listOf(field?.renamedFrom)]) columns.set(column, { package: id, version });
      }
      tables.set(table, columns);
    }
  }
  return tables;
}

/** Take the kept columns out of a drift reading: what is left is what `plan` proposes and `apply` may apply. */
export function keepInstalledAppColumns(
  stack: Pick<SchemaStack, 'allObjects' | 'kernel' | 'composition'>,
  found: readonly DriftEntry[],
): { drift: DriftEntry[]; kept: KeptInstalledColumn[] } {
  const tables = installedAppTables(stack);
  const recorded = columnsRecordedByUnreadApps(stack.composition);
  const drift: DriftEntry[] = [];
  const kept: KeptInstalledColumn[] = [];
  for (const entry of found) {
    const unread = entry.op.type === 'drop_column'
      ? recorded.get(rotationBaseOf(entry.table) ?? entry.table)?.get(entry.column!)
      : undefined;
    const owner = unread ?? isLeftoverOfInstalledApp(entry, tables);
    if (owner === undefined) drift.push(entry);
    else kept.push({ table: entry.table, column: entry.column!, ...owner, reason: unread ? 'app_not_read' : 'leftover' });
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
  const print = (reason: KeptInstalledColumn['reason'], heading: (count: number) => string): void => {
    const columns = kept.filter((column) => column.reason === reason);
    if (columns.length === 0) return;
    printInfo(heading(columns.length));
    for (const column of columns) console.log(chalk.dim(`      • ${column.table}.${column.column} (${ownerText(column)})`));
    console.log('');
  };
  print('leftover', (n) => `${n} leftover column(s) in the tables of installed apps are KEPT: no metadata declares them any more, `
    + 'and "os migrate apply" does not drop them, with --allow-destructive either:');
  print('app_not_read', (n) => `${n} column(s) that an installed app adds to these tables are KEPT although this run did not read `
    + 'the app: its install record declares them, and "os migrate apply" does not drop them, with --allow-destructive either:');
}
