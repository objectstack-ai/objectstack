// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/verify: the PostgreSQL store behind
// `bootStack(config, { databaseDriver: 'postgres', databaseUrl })`.
//
// The harness's default engine runs writers one after another, so a test for
// overselling is green on it whether the app is right or wrong. This one puts
// the app's own default store on a real PostgreSQL server.
//
// It keeps the harness's rule, that verify writes only to stores it creates:
//
//  - the store is a SCHEMA of the boot's own, `os_verify_` plus a random
//    suffix, handed to the driver as its search path, and dropped when the
//    stack stops or the boot fails;
//  - the server is named by the caller's `databaseUrl` and by nothing else. No
//    environment variable is read here, and `pg` would fill a host, port or
//    database the URL leaves out from `PGHOST` / `PGPORT` / `PGDATABASE`, so a
//    URL without a host or a database is refused and an absent port is written
//    in as 5432;
//  - a database that already holds a table, view or sequence is refused. The
//    `os_verify_` schemas are exempt: two test files on one database would
//    otherwise refuse each other.

import { randomBytes } from 'node:crypto';
import { createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';

/** The prefix of every schema this harness creates. */
export const VERIFY_SCHEMA_PREFIX = 'os_verify_';

/** One boot's PostgreSQL store. */
export interface PostgresStore {
  /** The default datasource's config: the caller's server, and this boot's schema. */
  readonly config: { readonly url: string; readonly schema: string };
  /** Refuse a database that is not empty, then create the schema. */
  open(): Promise<void>;
  /** Drop the schema and everything in it. Does nothing unless {@link open} created it. */
  drop(): Promise<void>;
}

/** A refusal in the ADR-0112 shape (`code` + `status`) a test asserts on. */
function refusal(message: string, code: string, status: number): Error {
  return Object.assign(new Error(message), { code, status });
}

/**
 * The store `opts` asks for, not opened yet: `undefined` for the other engines.
 * Refuses the option combinations that would otherwise be ignored or guessed at,
 * and the retired `'memory'`, which the type no longer admits but a caller that is
 * not type-checked can still pass.
 * ⛔ No message carries the URL: it holds a password.
 */
export function resolvePostgresStore(opts: {
  databaseDriver?: string;
  databaseUrl?: string;
  databaseFile?: string;
}): PostgresStore | undefined {
  const invalid = (message: string) => refusal(`verify: ${message}`, 'INVALID_REQUEST', 400);
  if (opts.databaseDriver === 'memory') {
    throw invalid(
      "BootOptions.databaseDriver 'memory' was removed. Leave the option out: the default store is an in-memory SQLite " +
        "database ('sqlite-wasm'), which dies with the stack as the memory store did.",
    );
  }
  if (opts.databaseDriver !== 'postgres') {
    if (opts.databaseUrl === undefined) return undefined;
    throw invalid("BootOptions.databaseUrl is read only with databaseDriver: 'postgres'. Set both, or neither.");
  }
  if (opts.databaseFile !== undefined) {
    throw invalid("BootOptions.databaseFile is the file of the SQLite store, and databaseDriver: 'postgres' has none. Drop it.");
  }
  if (typeof opts.databaseUrl !== 'string' || opts.databaseUrl.trim() === '') {
    throw invalid(
      "databaseDriver: 'postgres' needs BootOptions.databaseUrl, the URL of an empty PostgreSQL database for tests. " +
        'No environment variable is read in its place.',
    );
  }
  let url: URL | undefined;
  try {
    url = new URL(opts.databaseUrl.trim());
  } catch {
    // Refused below, without the parser's error: it quotes the URL.
  }
  if (
    !url ||
    !/^postgres(ql)?:$/.test(url.protocol) ||
    !(url.hostname || url.searchParams.get('host')) ||
    url.pathname.length < 2
  ) {
    throw invalid(
      'BootOptions.databaseUrl must name the host and the database, as postgres://user:password@host:5432/database does. ' +
        'A part it left out would be read from the environment (PGHOST, PGDATABASE).',
    );
  }
  if (!url.port && !url.searchParams.get('port')) url.searchParams.set('port', '5432');

  const config = { url: url.href, schema: `${VERIFY_SCHEMA_PREFIX}${randomBytes(8).toString('hex')}` };
  let created = false;
  return {
    config,
    async open() {
      await onServer(config.url, async (sql) => {
        const found = await sql(
          `SELECT n.nspname || '.' || c.relname AS name
             FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
              AND n.nspname <> 'information_schema' AND left(n.nspname, 3) <> 'pg_'
              AND left(n.nspname, ${VERIFY_SCHEMA_PREFIX.length}) <> '${VERIFY_SCHEMA_PREFIX}'
            ORDER BY 1 LIMIT 3`,
        );
        if (found.length > 0) {
          throw refusal(
            `verify: refusing to boot: the database BootOptions.databaseUrl names is not empty (it holds ` +
              `${found.map((row) => row.name).join(', ')}${found.length === 3 ? ', …' : ''}). Verify writes only to stores ` +
              'it creates, so it takes an empty database: create one for tests and name it. There is no switch around this refusal.',
            'RESOURCE_CONFLICT',
            409,
          );
        }
        await sql(`CREATE SCHEMA "${config.schema}"`);
        created = true;
      });
    },
    async drop() {
      if (!created) return;
      try {
        await onServer(config.url, async (sql) => {
          // The kernel is stopped, so nothing should hold the tables. If a
          // connection still does, say so instead of waiting for it forever.
          await sql(`SET lock_timeout = '15s'`);
          await sql(`DROP SCHEMA IF EXISTS "${config.schema}" CASCADE`);
        });
        created = false;
      } catch (e) {
        throw Object.assign(
          new Error(
            `verify: could not drop schema ${config.schema} of this boot: ${(e as Error).message}. It is still in the ` +
              `database BootOptions.databaseUrl names. Remove it with: DROP SCHEMA "${config.schema}" CASCADE`,
          ),
          { cause: e },
        );
      }
    },
  };
}

type Sql = (statement: string) => Promise<Array<Record<string, unknown>>>;

/** Run `work` on one connection of its own, built by the factory `objectstack dev` builds drivers with. */
async function onServer(url: string, work: (sql: Sql) => Promise<void>): Promise<void> {
  const handle = await createDefaultDatasourceDriverFactory().create({
    name: 'verify-postgres-store',
    driver: 'postgres',
    config: { url },
    serverAddress: true, // `BootOptions.databaseUrl` is the test operator's own
    pool: { min: 0, max: 1 },
  });
  const driver = handle.driver as { execute(statement: string): Promise<{ rows?: Array<Record<string, unknown>> }> };
  try {
    await handle.connect?.();
    await work(async (statement) => (await driver.execute(statement)).rows ?? []);
  } finally {
    await handle.disconnect?.();
  }
}
