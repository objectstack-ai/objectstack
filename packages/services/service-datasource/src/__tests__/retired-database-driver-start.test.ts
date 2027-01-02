// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a start does with a datasource on a retired driver: the ADR-0062 D5
 * rule every connect failure follows, with no exception for these two.
 *
 *  - one stored from Setup never stops the start;
 *  - one the project declares that nothing depends on does not either;
 *  - one the project declares that objects are bound or mapped to, or a
 *    federated one that asks to fail on a mismatch, stops it.
 *
 * The real plugin, engine, connection service and driver factory.
 */

// Loaded here, not inside a timed case: the source under test imports it lazily.
import '@objectstack/driver-sqlite-wasm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { DatasourceAdminService } from '../datasource-admin-service.js';
import type { DatasourceConnectionService } from '../datasource-connection-service.js';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { RETIRED_DRIVER_REMEDY } from '../connect-failure-remedy.js';
import { MOVE_FROM_MONGODB_URL } from '../retired-database-driver.js';
import { startAndConnect } from './outside-connects.fixture.js';

const SECRET = 'fixture-secret';

const RETIRED: Array<[driver: string, config: Record<string, unknown>, instead: string]> = [
  ['mongodb', { url: `mongodb://app:${SECRET}@db.internal:27017/app` }, MOVE_FROM_MONGODB_URL],
  ['mongo', { url: `mongodb://app:${SECRET}@db.internal:27017/app` }, MOVE_FROM_MONGODB_URL],
  ['memory', {}, "driver: 'sqlite'"],
];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) await engine.close?.();
});

/** A server on SQLite with `rows` saved from Setup, started. */
async function start(rows: Array<{ name: string; driver: string } & Record<string, unknown>> = []) {
  const ql = new ObjectQL();
  engines.push(ql);
  ql.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  const records = new Map<string, unknown>(rows.map((r) => [r.name, { origin: 'runtime', active: true, ...r }]));
  const services = new Map<string, unknown>([
    ['objectql', ql],
    ['data', ql],
    ['metadata', {
      get: async (_t: string, n: string) => records.get(n),
      list: async (t: string) => (t === 'datasource' ? [...records.values()] : []),
    }],
  ]);
  const logged: string[] = [];
  const log = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
  const ctx = {
    getService: (n: string) => {
      if (!services.has(n)) throw new Error(`no service: ${n}`);
      return services.get(n);
    },
    registerService: (n: string, s: unknown) => void services.set(n, s),
    hook: () => undefined,
    trigger: async () => {},
    logger: { info: log, warn: log, error: log, debug: log },
  };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory({}) });
  await plugin.init(ctx as never);
  await startAndConnect(plugin, ctx as never);
  return {
    ql,
    logged,
    admin: services.get('datasource-admin') as DatasourceAdminService,
    connection: services.get('datasource-connection') as DatasourceConnectionService,
  };
}

const stopped = (run: Promise<unknown>): Promise<Error | undefined> => run.then(() => undefined, (e: Error) => e);

describe.each(RETIRED)('a start with a datasource on `%s`', (driver, config, instead) => {
  it('stored from Setup: starts, only that one is unconnected, and the list says why', async () => {
    const { ql, admin, connection, logged } = await start([
      { name: 'old_store', driver, config },
      { name: 'lite', driver: 'sqlite', config: { filename: ':memory:' } },
    ]);
    expect(ql.getDriverByName('lite')).toBeDefined();
    expect(ql.getDriverByName('old_store')).toBeUndefined();
    expect(connection.getConnectionState('old_store')).toMatchObject({ status: 'failed-degraded' });

    const listed = (await admin.listDatasources()).find((d) => d.name === 'old_store');
    expect(listed?.statusReason).toContain('no longer supports');
    expect(listed?.statusReason).toContain(instead);
    expect(JSON.stringify([listed, logged])).not.toContain(SECRET);
  });

  it('declared, with nothing depending on it: starts, and says why it is not connected', async () => {
    const { ql, connection } = await start();
    const [result] = await connection.connectDeclared({ datasources: [{ name: 'spare', driver, config, autoConnect: true }] });
    expect(result).toMatchObject({ name: 'spare', status: 'failed-degraded', reason: expect.stringContaining(instead) });
    expect(ql.getDriverByName('spare')).toBeUndefined();
  });

  it('with a stored credential that cannot be read: names the retired driver, not the credential', async () => {
    const { connection } = await start();
    const [result] = await connection.connectDeclared({
      datasources: [{ name: 'spare', driver, config, autoConnect: true, external: { credentialsRef: 'sys_secret:gone' } }],
    });
    expect(result).toMatchObject({ status: 'failed-degraded', reason: expect.stringContaining(instead) });
    expect(result?.reason).not.toContain('credential');
  });

  it('started anyway with OS_ALLOW_DRIVER_CONNECT_FAILURE: does not promise that it becomes reachable', async () => {
    vi.stubEnv('OS_ALLOW_DRIVER_CONNECT_FAILURE', '1');
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const { connection } = await start();
    await connection.connectDeclared({
      datasources: [{ name: 'orders_db', driver, config }],
      objects: [{ name: 'order', datasource: 'orders_db' }],
    });
    const banner = stderr.mock.calls.map(([line]) => String(line)).find((line) => line.includes('DEGRADED BOOT'));
    expect(banner).toContain('until it is pointed at a supported database AND the server is restarted');
    expect(banner).not.toContain('reachable');
  });

  it('declared, with an object bound or mapped to it, or federated and strict: the start stops and says what to do', async () => {
    const { connection } = await start();
    const ds = { name: 'orders_db', driver, config };
    const refusals = [
      await stopped(connection.connectDeclared({ datasources: [ds], objects: [{ name: 'order', datasource: 'orders_db' }] })),
      await stopped(connection.connectDeclared({
        datasources: [ds],
        objects: [{ name: 'order' }],
        mappedObjects: { orders_db: ['order'] },
      } as never)),
      await stopped(connection.connectDeclared({
        datasources: [{ ...ds, schemaMode: 'external', external: { validation: { onMismatch: 'fail' } } }],
      } as never)),
    ];
    for (const err of refusals) {
      expect(err?.message).toContain("'orders_db'");
      expect(err?.message).toContain(instead);
      expect(err?.message.endsWith(RETIRED_DRIVER_REMEDY)).toBe(true);
      expect(err?.message).not.toMatch(new RegExp(`${SECRET}|db\\.internal|npm install`));
    }
  });
});
