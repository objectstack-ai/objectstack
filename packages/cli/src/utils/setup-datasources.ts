// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47949] The datasources made in Setup, for a boot that answers for every
 * object of the deployment (`os migrate value-shapes`, `files-to-references`).
 *
 * Such a datasource lives in a `sys_metadata` row alone. `os serve` restores and
 * connects it from `DatasourceAdminServicePlugin.start()`. That plugin is not
 * composed here: it connects beside the start without waiting, and it arms the
 * doors of a server. This module reads the same rows by the same rules and
 * connects them through the `datasource-connection` service this boot publishes,
 * so the connect policy, the held-back DDL (`DeferSchemaDdlPlugin`) and the
 * read-only posture of a dry run are the ones a declared datasource meets.
 *
 * The rules, each the server's own:
 *  - a stored row replays the conversions of data at rest, and a legacy
 *    organization's row is left out;
 *  - a name this host defines in code is the code's, whatever a row says;
 *  - one that is switched off is not connected, and what is placed on it is refused;
 *  - its credential is opened from `sys_secret` with the provider that sealed it.
 *    ⛔ No key is ever minted here (`./one-shot-settings.ts`).
 *
 * Two are this boot's. A datasource that no object is placed on is left alone. And
 * one whose SQLite file is not there is not connected: the server made that file
 * when the datasource was saved, so this is not where the server runs, and an empty
 * database in its place would be recorded as checked.
 * That holds for `sqlite-wasm` too: connecting it writes the file.
 * One that another system owns (`schemaMode`) is handed over like the rest, and
 * the connect policy blocks it, as it blocks a declared one. So its objects are
 * out of reach here, and only what the server serves from the default database is read there.
 *
 * When: on `kernel:ready`, in the last hook of it, and BEFORE the boot binds its
 * objects (`measureComposedCoverage`). The rows are readable only once the engine
 * has started, and the installed apps register in an earlier hook.
 *
 * An app made in Studio names its `defaultDatasource` in `sys_packages`, which
 * these boots do not load. Without that record the engine sends the app's objects
 * to the default database, where the server may keep none of their rows. So each such
 * package is registered as the server registers it, and the engine's own question,
 * "which database holds the rows?", places its objects.
 */

import { existsSync } from 'node:fs';
import { resolveDriverId } from '@objectstack/spec/data';
import { isMissingTableError } from '@objectstack/types';
import { CODE_DATASOURCE_NAMES_SERVICE } from './one-shot-env-credentials.js';

const SYSTEM_CTX = { isSystem: true } as const;

/** A stored datasource definition, as far as this module reads it. */
export interface StoredDatasourceRecord {
  readonly name: string;
  readonly active?: boolean;
  readonly driver?: unknown;
  readonly config?: Record<string, unknown>;
  readonly schemaMode?: unknown;
}

interface StoredRowsEngine {
  find?(object: string, query: object): Promise<Array<{ id?: unknown; name?: unknown; metadata?: unknown }>>;
  getDriverForObject?(name: string): unknown;
}

/**
 * The datasource rows of `sys_metadata` that the server would restore, by name.
 * Throws where the rows, or which of them are a legacy organization's, cannot be
 * read; a row that does not parse is left out.
 */
export async function readStoredDatasources(engine: StoredRowsEngine | undefined): Promise<Map<string, StoredDatasourceRecord>> {
  const found = new Map<string, StoredDatasourceRecord>();
  const rows = await engine?.find?.('sys_metadata', { where: { type: 'datasource', state: 'active' }, context: SYSTEM_CTX }) ?? [];
  if (rows.length === 0) return found;
  const { readLegacyOrganizationRows } = await import('@objectstack/metadata-core');
  const { applyConversionsToStoredItem } = await import('@objectstack/spec');
  const legacy = await readLegacyOrganizationRows(engine?.getDriverForObject?.('sys_metadata') as Parameters<typeof readLegacyOrganizationRows>[0]);
  for (const { id, name, metadata } of rows) {
    if (typeof name !== 'string' || legacy.has(String(id))) continue;
    try {
      const stored = (typeof metadata === 'string' ? JSON.parse(metadata) : metadata) as Record<string, unknown>;
      const record = applyConversionsToStoredItem('datasource', stored) as Record<string, unknown> | undefined;
      if (record) found.set(name, { ...record, name });
    } catch { /* the server skips it too */ }
  }
  return found;
}

/** Published by {@link SetupDatasourcesPlugin}: each datasource made in Setup that it did not connect, with the reason. */
export const SETUP_DATASOURCES_SERVICE = 'cli.setup-datasources';
export type SetupDatasourcesNotConnected = ReadonlyMap<string, string>;
/**
 * Published beside it: each object of an app made in Studio that the server serves
 * from the default database because of records there, by the datasource its app names,
 * where that one was not connected: it may hold newer ones. ⛔ Not where another system
 * owns the datasource: what it holds stops nothing, and the default database is read.
 */
export const SETUP_OBJECTS_UNSETTLED_SERVICE = 'cli.setup-objects-unsettled';

/** The members of the engine that place an object. */
interface PlacingEngine extends StoredRowsEngine {
  registry?: {
    getAllObjects?(): Array<{ name?: unknown; datasource?: unknown }>;
    getAllPackages?(): Array<{ manifest?: { id?: unknown; defaultDatasource?: unknown } }>;
    getPackage?(id: string): unknown;
    installPackage?(manifest: unknown, origin: 'authored'): unknown;
  };
  resolveEffectiveDatasource?(object: string): string | undefined;
  convertPackageBodyForward?(body: unknown): unknown;
  syncObjectSchema?(object: string): Promise<void>;
  markDatasourceUnavailable?(info: { name: string; kind: 'failed'; publicDetail?: string }): void;
}

interface ConnectionService {
  connect(record: unknown, opts: object): Promise<unknown>;
  getConnectionState(name: string): { availability: string; reason?: string } | undefined;
  markSwitchedOff(name: string): void;
}

interface Context {
  hook(name: string, handler: () => Promise<void>): void;
  getService(name: string): any;
  registerService(name: string, service: unknown): void;
  logger: { warn(message: string): void; error(message: string): void };
}

/** Connects the datasources made in Setup. Composed last, by `bootSchemaStack({ connectSetupDatasources: true })`. */
export class SetupDatasourcesPlugin {
  name = 'com.objectstack.cli.setup-datasources';
  version = '1.0.0';
  providesServices = [SETUP_DATASOURCES_SERVICE, SETUP_OBJECTS_UNSETTLED_SERVICE];

  init = async (ctx: Context): Promise<void> => {
    const notConnected = new Map<string, string>();
    ctx.registerService(SETUP_DATASOURCES_SERVICE, notConnected satisfies SetupDatasourcesNotConnected);
    const unsettled = new Map<string, string>();
    ctx.registerService(SETUP_OBJECTS_UNSETTLED_SERVICE, unsettled);
    this.connectAll = () => connectSetupDatasources(ctx, notConnected, unsettled);
  };

  private connectAll: () => Promise<void> = async () => {};

  start = async (ctx: Context): Promise<void> => {
    ctx.hook('kernel:ready', () => this.connectAll());
  };
}

async function connectSetupDatasources(ctx: Context, notConnected: Map<string, string>, unsettled: Map<string, string>): Promise<void> {
  const service = <T>(name: string): T | undefined => {
    try { return ctx.getService(name) as T; } catch { return undefined; }
  };
  const engine = service<PlacingEngine>('objectql');
  const connection = service<ConnectionService>('datasource-connection');
  if (!engine || typeof connection?.connect !== 'function') return;
  let stored: Map<string, StoredDatasourceRecord>;
  try {
    stored = await readStoredDatasources(engine);
  } catch (error) {
    // A database with no metadata table holds no datasource made in Setup. ⛔ Any other failure ends the boot:
    // without the rows, an app's objects would be looked for in the default database.
    if (isMissingTableError(error, 'sys_metadata')) return;
    throw error;
  }
  const inCode = service<{ has?(name: string): boolean }>(CODE_DATASOURCE_NAMES_SERVICE);
  for (const name of stored.keys()) if (inCode?.has?.(name)) stored.delete(name);
  if (stored.size === 0) return;
  await registerStudioPackages(engine, stored, ctx);

  const used = placedOn(engine);
  for (const [name, record] of stored) {
    if (!used.has(name)) continue;
    if (record.active === false) {
      connection.markSwitchedOff(name);
      notConnected.set(name, 'it is switched off in Setup');
      continue;
    }
    const file = await absentFileOf(record);
    if (file !== undefined) {
      const why = `its database file ${file} is not there. Run this where the server runs, from the directory it runs in`;
      engine.markDatasourceUnavailable?.({ name, kind: 'failed', publicDetail: why });
      notConnected.set(name, why);
      continue;
    }
    // Degrades on a failure, as the server's connect of a stored datasource does: the verdict is kept and named.
    try {
      await connection.connect(record, { context: { origin: 'runtime', trigger: 'runtime-admin' } });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      engine.markDatasourceUnavailable?.({ name, kind: 'failed', publicDetail: why });
      notConnected.set(name, why);
      continue;
    }
    const state = connection.getConnectionState(name);
    if (state?.availability !== 'available') notConnected.set(name, state?.reason ?? 'it could not be connected');
  }
  // Where a Studio app's rows are is asked once its datasource has a verdict, as on the server.
  const placement = (engine as Record<symbol, any>)[Symbol.for('objectstack.objectql.packageDatasourcePlacement')] as
    { settle(packageId?: string, options?: { sync?: boolean }): Promise<void>; notFollowed(packageId: string): { datasource: string; objects: readonly string[] } | undefined } | undefined;
  await placement?.settle(undefined, { sync: false });
  // The engine routes here only now, so each object is handed to the driver it is in: this DDL is held back. A
  // federated one too, as on the server: its sync writes nothing, and tells the driver which remote table it reads.
  for (const object of engine.registry?.getAllObjects?.() ?? []) {
    if (typeof object.name !== 'string') continue;
    const at = engine.resolveEffectiveDatasource?.(object.name);
    if (at !== undefined && stored.has(at) && connection.getConnectionState(at)?.availability === 'available') {
      try {
        await engine.syncObjectSchema?.(object.name);
      } catch (error) {
        const why = `object '${object.name}' could not be read there: ${error instanceof Error ? error.message : String(error)}`;
        ctx.logger.error(`What datasource '${at}' holds is NOT examined, and no verified run is recorded: ${why}. Fix the error and run this again.`);
        notConnected.set(at, why);
      }
    }
  }
  for (const { manifest } of engine.registry?.getAllPackages?.() ?? []) {
    const stays = typeof manifest?.id === 'string' ? placement?.notFollowed(manifest.id) : undefined;
    if (stays === undefined || !notConnected.has(stays.datasource) || isOwnedElsewhere(stored.get(stays.datasource))) continue;
    for (const object of stays.objects) unsettled.set(object, stays.datasource);
  }
}

/** Does another system own this datasource? */
const isOwnedElsewhere = (record: StoredDatasourceRecord | undefined): boolean =>
  record?.schemaMode === 'external' || record?.schemaMode === 'validate-only';

/** The file a stored SQLite datasource names, where it is absent. One that another system owns is not asked: it is never opened here. */
async function absentFileOf(record: StoredDatasourceRecord): Promise<string | undefined> {
  const { driver, config } = record;
  if (typeof driver !== 'string' || isOwnedElsewhere(record)) return undefined;
  const { resolveTursoUrl } = await import('@objectstack/service-datasource');
  const kind = resolveDriverId(driver);
  let named: unknown;
  if (kind === 'sqlite' || kind === 'sqlite-wasm') named = config?.filename;
  else if (kind === 'turso') named = /^file:(.*)$/is.exec(resolveTursoUrl({ driver, config: config ?? {} }))?.[1];
  const file = typeof named === 'string' ? named.trim() : '';
  if (file === '' || file.startsWith(':') || existsSync(file)) return undefined;
  // A replica's client reads the path as a url, the local engine as it is written.
  const path = file.replace(/[?#].*$/s, '');
  let plain = path;
  try { plain = decodeURIComponent(path); } catch { /* not escaped */ }
  return kind === 'turso' && (existsSync(path) || existsSync(plain)) ? undefined : file;
}

/** Every datasource name an object can be placed on here: its own, a mapping rule's, its package's default, and the platform logs'. */
function placedOn(engine: PlacingEngine): Set<string> {
  const names = new Set<string>(['telemetry']);
  const add = (name: unknown): void => { if (typeof name === 'string') names.add(name); };
  for (const { manifest } of engine.registry?.getAllPackages?.() ?? []) add(manifest?.defaultDatasource);
  for (const { name, datasource } of engine.registry?.getAllObjects?.() ?? []) {
    add(datasource);
    if (typeof name === 'string') add(engine.resolveEffectiveDatasource?.(name));
  }
  return names;
}

/**
 * Register the packages of `sys_packages` whose `defaultDatasource` is one of
 * `stored`, as the package service's start does: the latest version of each, never
 * over one that is registered, and not one this release does not load. Every
 * other package is left as these boots leave it. ⚠ One whose default is a
 * datasource the project defines in code is among those: its objects are looked
 * for in the default database here, and the server keeps them in that datasource.
 */
async function registerStudioPackages(
  engine: PlacingEngine,
  stored: ReadonlyMap<string, StoredDatasourceRecord>,
  ctx: Context,
): Promise<void> {
  const { registry } = engine;
  if (!registry?.installPackage || !registry.getPackage) return;
  const { checkProtocolCompat } = await import('@objectstack/metadata-core');
  for (const manifest of await readPackageManifests(engine.getDriverForObject?.('sys_metadata'))) {
    const { id, defaultDatasource } = manifest as { id?: unknown; defaultDatasource?: unknown };
    if (typeof id !== 'string' || typeof defaultDatasource !== 'string' || !stored.has(defaultDatasource)) continue;
    if (registry.getPackage(id) || checkProtocolCompat(manifest as never).status === 'incompatible') continue;
    try {
      registry.installPackage(engine.convertPackageBodyForward?.(manifest) ?? manifest, 'authored');
    } catch (error) {
      ctx.logger.warn(`Package '${id}' from sys_packages could not be registered: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** The manifest of the latest row of each package in `sys_packages`; none where the table is absent. */
async function readPackageManifests(driver: unknown): Promise<unknown[]> {
  const { resolvePlannedDriverExec } = await import('./unmanaged-tables.js');
  const { normalizeRows } = await import('@objectstack/metadata-protocol');
  const exec = resolvePlannedDriverExec(driver);
  // Asked first: an `execute()` the database refuses is logged by the driver, and an absent table is no fault.
  const columns = await (driver as { listPhysicalColumns?(table: string): Promise<string[]> } | undefined)?.listPhysicalColumns?.('sys_packages');
  if (!exec || columns?.length === 0) return [];
  const latest = new Map<unknown, unknown>();
  const rows = await exec('SELECT id, manifest FROM sys_packages '
    + 'WHERE (id, updated_at) IN (SELECT id, MAX(updated_at) FROM sys_packages GROUP BY id)', [])
    .catch((error: unknown) => { if (isMissingTableError(error, 'sys_packages')) return []; throw error; });
  for (const row of normalizeRows(rows)) {
    try {
      latest.set(row.id, typeof row.manifest === 'string' ? JSON.parse(row.manifest) : row.manifest);
    } catch {
      latest.delete(row.id); // the server does not load a package whose latest row cannot be read
    }
  }
  return [...latest.values()].filter((manifest) => manifest !== null && typeof manifest === 'object');
}

/**
 * Open a datasource's credential in `sys_secret`, with the provider `os serve`
 * sealed it with: the one a plugin registered on this boot, else the local
 * provider over a key that already exists. Asked for a credential only, so a run
 * that needs none looks for no key. Throws the reason where there is no provider.
 */
export function setupDatasourceSecrets(ctx: { getServices?(): Map<string, unknown>; getService(name: string): any }): {
  resolve(credentialsRef: string): Promise<string | undefined>;
} {
  let provider: Promise<import('@objectstack/spec/contracts').ICryptoProvider> | undefined;
  const choose = async () => {
    const registered = ctx.getServices?.().get('crypto-provider');
    if (registered) return registered as import('@objectstack/spec/contracts').ICryptoProvider;
    const { oneShotCrypto } = await import('./one-shot-settings.js');
    const { declaredBy, key } = await oneShotCrypto();
    if (declaredBy !== null) throw new Error(`the plugin '${declaredBy}' provides the key of this deployment, and this command did not start it`);
    if (!key?.provider) throw new Error(`no data key is available to this run. Run it with the OS_SECRET_KEY, or the key file, of the server`);
    return key.provider;
  };
  return {
    resolve: async (credentialsRef) => {
      const { createDatasourceSecretBinder } = await import('@objectstack/service-datasource');
      const engine = ctx.getService('objectql');
      return createDatasourceSecretBinder({ engine, cryptoProvider: await (provider ??= choose()) }).resolve(credentialsRef);
    },
  };
}
