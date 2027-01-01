// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47139] The ONE reading of "which database are this deployment's objects
 * in?" for the commands that print it, on the setup where the opened primary is
 * not the answer.
 *
 * A default datasource declared by `host` / `port` / `database`, with no `url`,
 * is no database URL (`datasourceUrlOf`, `@objectstack/runtime`: it never
 * assembles one its author did not write). So the resolution goes on to the
 * default SQLite file and opens it as the primary, while the `datasourceMapping`
 * default rule puts every object in the declared server. `os migrate plan` /
 * `apply`, `os dev`, `os start` and the ready banner each described the primary,
 * and so named a local file while they read and changed the server.
 *
 * This module changes what is SAID, never what is opened: no URL is built here,
 * and no table moves. The primary goes on holding what is written to it without
 * an object, the package registry's `sys_packages`, and each reader below says
 * so beside the database it names.
 *
 * Two readings of one fact, by what the caller has:
 *
 *  - {@link readRoutedDefault}: a booted kernel. The engine answers.
 *  - {@link readDeclaredDefaultOfArtifact}: `os dev` / `os start`, which print
 *    before their `serve` child boots. The compiled artifact answers.
 *
 * [#47247] {@link scopeDeclaredConnects} is the one member that decides what is
 * connected: which declared datasources a one-shot boot opens at all.
 *
 * Both answer nothing when an operator named the database (`--database`,
 * `OS_DATABASE_URL`): a `default: true` rule yields to it, and it is the primary.
 */

import path from 'node:path';
import { readFileSync } from 'node:fs';
import chalk from 'chalk';
import { resolveDriverId } from '@objectstack/spec/data';
import { hasPlatformObjectPrefix } from '@objectstack/spec/system';
import { describeDriverConnection, describeDriverSqliteFile } from './connection-display.js';
import { printInfo, printKV } from './format.js';
import type { DatabaseSource, SchemaStack, SqlDriverLike } from './schema-migrate.js';

/** `OPERATOR_NAMED_DATABASE_SERVICE` (`@objectstack/runtime`, not exported): present when an operator named the primary. */
const OPERATOR_NAMED_DATABASE_SERVICE = 'operator-named-database';

/** Knex client or driver id → the port its server listens on when none is declared. */
const DEFAULT_PORTS: Record<string, string> = {
  pg: '5432', postgres: '5432', postgresql: '5432', mysql: '3306', mysql2: '3306', mongodb: '27017',
};

/** The bag a driver config (`{ client, connection }`) or a declaration's `config` keeps its connection in. */
function connectionBag(config: unknown): Record<string, unknown> {
  if (!config || typeof config !== 'object') return {};
  const cfg = config as Record<string, unknown>;
  return cfg.connection && typeof cfg.connection === 'object' ? cfg.connection as Record<string, unknown> : cfg;
}

/**
 * A connection as an operator reads it, never with a credential
 * ({@link describeDriverConnection}). A server declared by its database alone
 * is on `localhost`, the host the spec's config contract gives it.
 */
export function describeDatabase(config: unknown): string | undefined {
  const described = describeDriverConnection(config);
  if (described !== undefined) return described;
  const { database, port } = connectionBag(config);
  if (typeof database !== 'string' || database === '') return undefined;
  return `localhost${port === undefined || port === null || port === '' ? '' : `:${String(port)}`}/${database}`;
}

/** A connection's identity: the file, or the server's host, port and database, however it is spelled. */
function databaseIdentity(config: unknown): string | undefined {
  const file = describeDriverSqliteFile(config);
  if (file !== undefined) return `file:${path.resolve(file)}`;
  const described = describeDatabase(config);
  if (described === undefined || described === ':memory:') return undefined;
  const client = (config as { client?: unknown } | null)?.client;
  try {
    const url = new URL(described.includes('://') ? described : `x://${described}`);
    const port = url.port || DEFAULT_PORTS[url.protocol.slice(0, -1)] || DEFAULT_PORTS[String(client)] || '';
    return `${url.hostname.toLowerCase()}:${port}${url.pathname.replace(/\/$/, '')}`;
  } catch {
    return described;
  }
}

/** Do two driver configs address one database? Never true of a private in-memory one. */
export function isSameDatabase(a: unknown, b: unknown): boolean {
  const identity = databaseIdentity(a);
  return identity !== undefined && identity === databaseIdentity(b);
}

/** Does a driver config name a SQLite database: a file, or a private in-memory one? */
function isSqlite(config: unknown): boolean {
  return typeof connectionBag(config).filename === 'string';
}

/** The declared datasource the deployment's objects are in, beside a primary that is another database. */
export interface RoutedDefault<D> {
  /** Its declared name. */
  datasource: string;
  /** Its database, credential-free ({@link describeDatabase}), or the driver when it has no address to read. */
  database: string;
  /** Its live driver. */
  driver: D;
}

/**
 * The declared datasource a booted deployment routes its objects to by default,
 * when that is another database than `primary`, the SQLite database the boot
 * fell back to. `null` otherwise: no such rule, an operator named the primary,
 * a primary resolved from the declaration itself (its `url` or `filename`), or
 * a datasource with no live driver.
 *
 * The engine's own rule match is asked, never a second reading of the rules: a
 * name no object has matches exactly the rules that cover every object.
 */
export function readRoutedDefault<D extends { config?: any }>(kernel: unknown, primary: D | null): RoutedDefault<D> | null {
  const service = (name: string): any => {
    try { return (kernel as { getService?: (n: string) => unknown } | null)?.getService?.(name); } catch { return undefined; }
  };
  if (primary === null || !isSqlite(primary.config) || service(OPERATOR_NAMED_DATABASE_SERVICE) !== undefined) return null;
  const engine = service('objectql');
  const datasource: unknown = engine?.resolveMappedDatasource?.('');
  if (typeof datasource !== 'string' || datasource === 'default') return null;
  const driver = engine.getDriverByName?.(datasource) as D | undefined;
  if (!driver || isSameDatabase(primary.config, driver.config)) return null;
  const client: unknown = driver.config?.client;
  return {
    datasource,
    database: describeDatabase(driver.config) ?? (typeof client === 'string' ? client : 'unknown'),
    driver,
  };
}

/**
 * [#47139] The database a command on a booted schema stack reports on, and who
 * named it: {@link SchemaStack.declaredDefault} when the boot has one, else the
 * primary. [#47190] The data commands (the `os migrate` family, `os audit
 * verify`, `os storage orphans`, `os plugin trust`) take the `database` of their
 * `--json` document from it, and never `dbLabel`, which is the primary alone:
 * `data-command-database.contract.test.ts` holds each of them to that.
 */
export function reportedDatabase(
  stack: Pick<SchemaStack, 'dbLabel' | 'dbSource' | 'declaredDefault' | 'drivers'>,
): { database: string; source: DatabaseSource; driver: SqlDriverLike | undefined; localDatabaseNote: string | null } {
  const declared = stack.declaredDefault;
  if (!declared) return { database: stack.dbLabel, source: stack.dbSource, driver: stack.drivers?.[0], localDatabaseNote: null };
  return {
    database: declared.database,
    source: { kind: 'config-datasource', datasource: declared.datasource },
    driver: declared.driver,
    localDatabaseNote: declared.localDatabaseNote,
  };
}

/**
 * [#47190] The `Database:` line of a data command, from {@link reportedDatabase}.
 * The local file has a line of its own where the run reads it as well: an object
 * of this deployment is in it.
 */
export function printReportedDatabase(stack: Parameters<typeof reportedDatabase>[0]): void {
  const { database, localDatabaseNote } = reportedDatabase(stack);
  printInfo(`Database: ${chalk.white(database)}`);
  if (localDatabaseNote !== null && stack.declaredDefault?.localObjects === true) printInfo(localDatabaseNote);
}

/** The way round a declared default that did not connect: true of the rule that yields, and of no other. */
const NAMED_DATABASE_WAY_ROUND =
  'Or name the database in OS_DATABASE_URL (or --database-url), with its credentials: it takes the place of the '
  + 'declared default where the datasourceMapping rule is `default: true`, and not where it is for objectPattern \'*\'.';

/** The members of `DatasourceConnectionService` that {@link scopeDeclaredConnects} works on. */
interface DeclaredConnects {
  connectDeclared(input: {
    datasources: readonly { name: string }[];
    mappedObjects?: Readonly<Record<string, readonly string[]>>;
  }): Promise<Array<{ name: string; status: string }>>;
  getConnectionState(name: string): { availability: string } | undefined;
}

/**
 * [#47247] Which declared datasources a one-shot boot connects, and what one
 * that does not connect does to the command.
 *
 *  - `platform`, every boot that asks for nothing: the declared default, where
 *    a `datasourceMapping` rule puts every object the command can read, and a
 *    datasource a rule keeps a PLATFORM object in. Another declared datasource
 *    is left alone, as it was: a command over `sys_metadata` or the trusted
 *    keys opens no connection to an archive an app's object is bound to, and
 *    one that is down does not stop it.
 *  - `every`, a boot whose subject is every object (`composeDeclaredDatasources:
 *    true`): what `os serve` connects.
 *
 * A declared default that does not connect ends the boot in both, by the
 * refusal `os serve` gives, with the way round that a command has added. Under
 * `platform` any other one is a warning: the command that reads an object kept
 * there gets the engine's own refusal of it, and the others never needed it.
 */
export function scopeDeclaredConnects(
  service: DeclaredConnects,
  opts: { scope: 'every' | 'platform'; home: () => string | undefined; logger?: { warn?: (message: string) => void } },
): void {
  const connect = service.connectDeclared.bind(service);
  const connectHome = async (input: Parameters<typeof connect>[0]): ReturnType<typeof connect> => {
    try {
      return await connect(input);
    } catch (error) {
      const home = opts.home();
      if (home === undefined || service.getConnectionState(home)?.availability !== 'failed') throw error;
      throw new Error(`${error instanceof Error ? error.message : String(error)} ${NAMED_DATABASE_WAY_ROUND}`, { cause: error });
    }
  };
  if (opts.scope === 'every') {
    service.connectDeclared = connectHome;
    return;
  }
  service.connectDeclared = async (input) => {
    const home = opts.home();
    const isHome = (ds: { name: string }): boolean => ds?.name === home;
    const others = input.datasources.filter((ds) => !isHome(ds) && input.mappedObjects?.[ds?.name]?.some(hasPlatformObjectPrefix));
    const results = await connectHome({ ...input, datasources: input.datasources.filter(isHome) });
    // One by one, so that one that is down does not keep the next from connecting.
    for (const ds of others) {
      try {
        results.push(...await connect({ ...input, datasources: [ds] }));
      } catch (error) {
        opts.logger?.warn?.(
          `This command goes on without '${ds.name}': only a read or a write of an object kept there fails. `
          + (error instanceof Error ? error.message : String(error)),
        );
      }
    }
    return results;
  };
}

/** What `os dev` / `os start` print of the declared default, read off the compiled artifact. */
export interface DeclaredDefault {
  datasource: string;
  database: string;
  /** A rule also sends objects to `default`, the local file. */
  localObjects: boolean;
  /**
   * `OS_DATABASE_URL` takes the rule's place (`yieldDefaultRules`,
   * `@objectstack/runtime`). A rule for `objectPattern: '*'` stays, and the boot
   * refuses a named database that would hold no object.
   */
  yields: boolean;
}

/**
 * {@link readRoutedDefault} for the commands that print before anything boots:
 * the default rule of the artifact at `artifactPath`, matched as the engine
 * matches it (lowest `priority` first), with its declaration read through the
 * conversions the boot's own loader applies. `undefined` unless `resolved` is
 * the project's default file: an operator's URL wins over the declaration, and
 * a declaration that is a URL or a file is what `resolved` already names.
 */
export async function readDeclaredDefaultOfArtifact(
  resolved: { readonly url: string; readonly source: string },
  artifactPath: string | undefined,
): Promise<DeclaredDefault | undefined> {
  if (!isDefaultFile(resolved) || !artifactPath || /^https?:\/\//i.test(artifactPath)) return undefined;
  let bundle: any;
  try {
    const parsed = JSON.parse(readFileSync(artifactPath, 'utf8'));
    const { applyArtifactForwardConversions } = await import('@objectstack/metadata-core');
    const { resolveArtifactCollections } = await import('@objectstack/runtime');
    const unwrapped = parsed?.schemaVersion != null && parsed?.metadata !== undefined ? parsed.metadata : parsed;
    bundle = resolveArtifactCollections(applyArtifactForwardConversions(unwrapped).definition);
  } catch {
    return undefined; // absent or malformed: the boot's own loader says so
  }
  return readDeclaredDefaultOfBundle(resolved, bundle);
}

/** Did the resolution end at the project's default file, because nobody named a database? */
export function isDefaultFile(resolved: { readonly source: string }): boolean {
  return resolved.source === 'unified-default' || resolved.source === 'legacy-file';
}

/** The same reading, of collections already resolved (`resolveArtifactCollections`): an artifact's, or a config's. */
export function readDeclaredDefaultOfBundle(resolved: { readonly url: string }, bundle: any): DeclaredDefault | undefined {
  const rules = (Array.isArray(bundle?.datasourceMapping) ? bundle.datasourceMapping : [])
    .filter((rule: any) => typeof rule?.datasource === 'string')
    .sort((a: any, b: any) => (a.priority ?? 1000) - (b.priority ?? 1000));
  const rule = rules.find((r: any) => r.default === true || r.objectPattern === '*');
  if (!rule || rule.datasource === 'default') return undefined;
  const declared: any[] = Array.isArray(bundle.datasources)
    ? bundle.datasources
    : Object.entries(bundle.datasources ?? {}).map(([name, def]) => ({ name, ...(def as object) }));
  const ds = declared.find((d) => d?.name === rule.datasource);
  if (!ds) return undefined;
  const file = resolved.url.replace(/^file:/, '');
  if (isSameDatabase({ filename: file }, ds.config)) return undefined;
  return {
    datasource: rule.datasource,
    database: describeDatabase(ds.config) ?? String(resolveDriverId(ds.driver) ?? ds.driver),
    localObjects: rules.slice(0, rules.indexOf(rule)).some((r: any) => r.datasource === 'default'),
    yields: rule.default === true && rule.objectPattern !== '*',
  };
}

/**
 * A driver as the ready banner names it: `client` is a class for the wasm driver, never printed.
 * The Turso driver extends the SQL one and inherits its SQLite `client`, which a remote database
 * never uses: it is named as `resolveStorageDefinition` names it.
 */
export function describeDriverLabel(driver: any): string {
  if (driver?.name === 'com.objectstack.driver.turso') return 'TursoDriver(libsql)';
  const client: unknown = driver?.config?.client;
  return typeof client === 'string' ? `SqlDriver(${client})` : (driver?.constructor?.name ?? driver?.name ?? 'Driver');
}

/** Who named the declared default, as every one of these lines says it. */
export function describeDeclaredDefaultSource(datasource: string): string {
  return `the project config's default datasource "${datasource}"`;
}

/** What `os dev` / `os start` say the local file holds, beside the database they name. */
export function describeLocalFileOf(declared: DeclaredDefault): string {
  return declared.localObjects
    ? 'the package registry, sys_packages, and the objects a datasourceMapping rule sends to "default"'
    : 'the package registry, sys_packages';
}

/**
 * The database rows of `os dev` / `os start`: the opened database, or the
 * declared default the objects are in and, beside it, what the opened file holds.
 */
export function printDatabaseRows(opened: string, declared: DeclaredDefault | undefined): void {
  if (!declared) {
    printKV('Database', opened, '🗄️');
    return;
  }
  printKV('Database', `${declared.database} (${describeDeclaredDefaultSource(declared.datasource)})`, '🗄️');
  printKV('Local file', `${opened} (${describeLocalFileOf(declared)})`, '🗄️');
}

/**
 * The local database `os migrate plan` / `apply` opened beside the declared
 * default, and what of this deployment is in it: `tables` is what the boot
 * found there, `sys_packages` first when it composed the package registry. A
 * data command's boot composes none, so an empty list speaks of objects alone.
 */
export function describeLocalDatabase(file: string, tables: readonly string[], routed: { database: string }): string {
  const shown = tables.slice(0, 5).map((table) => (table === 'sys_packages' ? 'sys_packages (the package registry)' : table));
  const more = tables.length > shown.length ? ` and ${tables.length - shown.length} more table(s)` : '';
  if (tables.length === 0) return `Local database file: ${file}, for no object of this deployment.`;
  return `Local database file: ${file}, for ${shown.join(', ')}${more}, not kept in ${routed.database}.`;
}

/**
 * The databases a set of changes goes to, for the confirmation of `os migrate
 * apply`: `names` in the order found, with `database`, the one the command
 * reports on, first.
 */
export function describeChangeTargets(
  names: readonly string[],
  stack: { database: string; telemetryDatabase: string | null },
): string {
  const distinct = [...new Set(names)];
  const ordered = distinct.includes(stack.database) || distinct.length === 0
    ? [stack.database, ...distinct.filter((name) => name !== stack.database)]
    : distinct;
  const shown = ordered.map((name) => (name !== stack.telemetryDatabase ? name
    : `${ordered.length > 1 ? 'its' : 'the'} telemetry database ${name}`));
  return shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}
