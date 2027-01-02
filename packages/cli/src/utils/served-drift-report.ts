// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45343] What `os serve` says about a column or an index no metadata
 * declares, on a deployment with INSTALLED apps.
 *
 * The schema sync of the start phase reports the database's drift, and the
 * install-local door registers the installed apps after it, on `kernel:ready`.
 * So everything such an app adds to another app's table was reported as
 * orphaned at every start, with the command that drops it, and the
 * artifact-pinned boot (`artifact-boot-migration.ts`) refused to start over it.
 *
 * Here the driver holds those entries back while the apps are missing
 * ({@link createServedDriftReportPlugin}), and they are judged when the door has
 * registered what it can: by the rule `os migrate plan` and `apply` use
 * ({@link keepInstalledAppColumns}), so a start never names a drop the command
 * would not do. While an installed app is not loaded nobody knows all it uses,
 * so no line of that start advises a drop.
 *
 * Nothing here changes a table. A deployment whose install ledger is empty, and
 * a composition with no install door, reports as it always did, when it always
 * did.
 */

import type { ManagedDriftEntry } from '@objectstack/driver-sql';
import type { InstalledPackageNotRead, InstalledPackagesReading } from '@objectstack/cloud-connection';
import {
  columnsRecordedByUnreadApps,
  describeKeptTable,
  keepInstalledAppColumns,
  type InstalledTableOwner,
} from './installed-app-columns.js';
import type { SchemaStack } from './schema-migrate.js';

/** The install-local door's plugin name: what runs on `kernel:ready` after it depends on it. */
export const INSTALL_DOOR_PLUGIN = 'com.objectstack.runtime.marketplace-install-local';
/** Connects the default database in its `init()` (`DefaultDatasourcePlugin`, `@objectstack/runtime`). */
const DEFAULT_DATASOURCE_PLUGIN = 'com.objectstack.runtime.default-datasource';
/** The service that door registers in its `init()` (`INSTALL_LOCAL_DOOR_SERVICE`, `@objectstack/cloud-connection`). */
const INSTALL_DOOR_SERVICE = 'marketplace-install-local';

type Services = { getService(name: string): unknown };
/** The host's own door when it composed one. It may keep its ledger elsewhere (`storageDir`). */
export type HostInstallDoor = object | undefined;

interface Listing {
  dir: string;
  files: string[];
  entries: Array<{ manifestId?: unknown; version?: unknown; manifest?: any } | null>;
  skipped: Array<{ file: string; cause: unknown }>;
}

/** The door this boot composed, whoever composed it, or `undefined`. */
const installDoorOf = (ctx: Services): { takeSharedInstalls?(): Promise<void> } | undefined => {
  try { return ctx.getService(INSTALL_DOOR_SERVICE) as ReturnType<typeof installDoorOf>; } catch { return undefined; }
};

/** The install ledger this boot rehydrates, or `null` with no door composed or no record in it. */
async function installLedger(ctx: Services, door: HostInstallDoor): Promise<Listing | null> {
  if (!installDoorOf(ctx)) return null;
  const { LocalManifestSource } = await import('@objectstack/cloud-connection');
  const storageDir = (door as { storageDir?: unknown } | undefined)?.storageDir;
  const listing = new LocalManifestSource(typeof storageDir === 'string' ? storageDir : undefined).listWithoutAdopting() as Listing;
  return listing.entries.length + listing.skipped.length === 0 ? null : listing;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Every record of the ledger as one that was not read, or only those `registered` says no to. */
function notReadOf(listing: Listing, registered: (record: { manifestId?: unknown; manifest?: any }) => boolean): InstalledPackageNotRead[] {
  return [
    ...listing.skipped.map(({ file, cause }): InstalledPackageNotRead => ({
      file, id: null, version: null, reason: 'unreadable_file', message: cause instanceof Error ? cause.message : String(cause),
    })),
    ...listing.entries.flatMap((record, i): InstalledPackageNotRead[] => (record && registered(record) ? [] : [{
      file: listing.files[i]!, id: text(record?.manifestId), version: text(record?.version),
      reason: 'not_registered', message: 'this start did not load it',
    }])),
  ];
}

type Registry = {
  getPackage?: (id: string) => { source?: unknown } | undefined;
  getAllObjects?: () => ReturnType<SchemaStack['allObjects']>;
};

/** An install is loaded when the engine holds each package it carries, registered by the door. */
function isLoaded(registry: Registry | undefined, record: { manifestId?: unknown; manifest?: any }): boolean {
  const packages = record.manifest?.packages ?? record.manifest?.manifest?.packages;
  const members = (Array.isArray(packages) ? packages : []).map((p) => p?.manifest?.id).filter((id) => typeof id === 'string');
  const ids = members.length > 0 ? members : [record.manifestId];
  return ids.every((id) => typeof id === 'string' && registry?.getPackage?.(id)?.source === 'marketplace');
}

const compositionOf = (listing: Listing, notRead: InstalledPackageNotRead[]): SchemaStack['composition'] => {
  const reading: InstalledPackagesReading = {
    ledger: listing.dir,
    notRead,
    // Only whether there is one is asked of it (`installedAppTables`).
    read: listing.entries.flatMap((r) => (text(r?.manifestId) ? [{ id: r!.manifestId as string, version: text(r!.version) ?? '' }] : [])),
  };
  return { installedPackages: { reading } } as unknown as SchemaStack['composition'];
};

/**
 * The columns the install records of this deployment name, whether or not this
 * boot can load the apps, by table: what is known before the door registers
 * anything. `null` when no app is installed here.
 */
export async function columnsOfInstalledApps(
  ctx: Services,
  door: HostInstallDoor,
): Promise<ReadonlyMap<string, ReadonlyMap<string, InstalledTableOwner>> | null> {
  const listing = await installLedger(ctx, door);
  return listing && columnsRecordedByUnreadApps(compositionOf(listing, notReadOf(listing, () => false)));
}

/** A drop is what these two entries propose, whoever the column or index belongs to. */
export const proposesDrop = (d: ManagedDriftEntry): boolean =>
  d.category === 'destructive' && (d.op.type === 'drop_column' || d.op.type === 'drop_index');

const DROP_REMEDY = ' — "os migrate apply --allow-destructive" to drop it.';
const findingOf = (d: ManagedDriftEntry): string =>
  (d.message.endsWith(DROP_REMEDY) ? d.message.slice(0, -DROP_REMEDY.length) : d.message);

const nameOf = (pkg: InstalledPackageNotRead, ledger: string): string => (pkg.id === null
  ? `the app recorded in ${pkg.file} (in ${ledger})`
  : `the installed app ${pkg.id}${pkg.version ? `@${pkg.version}` : ''}`);

/** What the entries that propose a drop come to, once the door has registered the installed apps. */
export interface JudgedDrops {
  /** Declared by nothing, every installed app included: reported and refused over as ever. */
  orphaned: ManagedDriftEntry[];
  /** Kept, or not known: the text says why, and names no drop. */
  said: Array<{ entry: ManagedDriftEntry; text: string }>;
  /** The installed apps this start did not load, by name. While there is one, nothing is `orphaned`. */
  notLoaded: string[];
}

/** Judge them. Ask only after the door's own `kernel:ready` work. */
export async function judgeDrops(ctx: Services, door: HostInstallDoor, entries: readonly ManagedDriftEntry[]): Promise<JudgedDrops> {
  const listing = await installLedger(ctx, door);
  if (listing === null) return { orphaned: [...entries], said: [], notLoaded: [] };
  const registry = (ctx.getService('objectql') as { registry?: Registry } | undefined)?.registry;
  const notRead = notReadOf(listing, (record) => isLoaded(registry, record));
  const { drift, kept } = keepInstalledAppColumns({
    allObjects: () => registry?.getAllObjects?.() ?? [],
    kernel: ctx as SchemaStack['kernel'],
    composition: compositionOf(listing, notRead),
  }, entries);
  const said = kept.map((column) => {
    const entry = entries.find((d) => d.op.type === 'drop_column' && d.table === column.table && d.column === column.column)!;
    const app = `${column.package}${column.version ? `@${column.version}` : ''}`;
    return {
      entry,
      text: column.reason === 'leftover'
        ? `${findingOf(entry)}. ${describeKeptTable(column)}`
        : `${column.table}.${column.column}: the installed app ${app} declares this column, and this start did not load the app. `
          + 'Keep the column: it holds the data of the app.',
    };
  });
  const notLoaded = notRead.map((pkg) => nameOf(pkg, listing.dir));
  if (notLoaded.length === 0) {
    // The door registers an app and goes on when the sync after it fails, and the
    // reading held for a table is then older than the app: a column its record
    // names is declared now, so there is nothing to report about it.
    const recorded = await columnsOfInstalledApps(ctx, door);
    const orphaned = drift.filter((d) => !(d.op.type === 'drop_column' && recorded?.get(d.table)?.has(d.op.column)));
    return { orphaned, said, notLoaded };
  }
  const because = `. Keep it for now: this start did not load ${notLoaded.join(', ')}, which may use it.`;
  return { orphaned: [], said: [...said, ...drift.map((entry) => ({ entry, text: findingOf(entry) + because }))], notLoaded };
}

/**
 * The symbol and the shape `@objectstack/driver-sql` reads
 * (`src/held-drift-report.ts`, which says what a hold is). Only the plugin below
 * sets it. ⚠️ Not an API: change both sides together.
 */
const HOLD_KEY = Symbol.for('objectstack.driverSql.heldDriftReport');
type Hold = Map<object, Map<string, {
  readonly entries: readonly ManagedDriftEntry[];
  report(entries: readonly ManagedDriftEntry[]): Promise<void>;
  say(entry: ManagedDriftEntry, text: string): void;
}>>;
const holds = globalThis as unknown as Record<symbol, Hold | undefined>;

/**
 * Open the hold before the first schema sync, and report what it holds when the
 * installed apps are registered. Compose it anywhere: `init()` runs before every
 * `start()`, and the dependency on the door puts this hook behind the door's.
 */
export function createServedDriftReportPlugin(door: HostInstallDoor): object {
  let hold: Hold | undefined;
  const release = (): void => { if (hold && holds[HOLD_KEY] === hold) delete holds[HOLD_KEY]; };
  return {
    name: 'com.objectstack.cli.served-drift-report',
    version: '1.0.0',
    optionalDependencies: [INSTALL_DOOR_PLUGIN, DEFAULT_DATASOURCE_PLUGIN],
    init: async (ctx: Services): Promise<void> => {
      // [#48201] On a shared database the installs are in it, and this server's
      // ledger may be older than they are, or empty on a new disk.
      await installDoorOf(ctx)?.takeSharedInstalls?.();
      if ((await installLedger(ctx, door)) === null) return;
      hold = holds[HOLD_KEY] = new Map();
    },
    start: async (ctx: Services & { hook(name: string, handler: () => Promise<void>): void }): Promise<void> => {
      ctx.hook('kernel:ready', async () => {
        if (!hold) return;
        release();
        for (const table of [...hold.values()].flatMap((tables) => [...tables.values()])) {
          if (table.entries.length === 0) continue;
          const { orphaned, said } = await judgeDrops(ctx, door, table.entries);
          for (const { entry, text: line } of said) table.say(entry, line);
          await table.report(orphaned);
        }
        hold = undefined;
      });
    },
    // A boot that fails before `kernel:ready` leaves no hold behind.
    destroy: async (): Promise<void> => release(),
  };
}
