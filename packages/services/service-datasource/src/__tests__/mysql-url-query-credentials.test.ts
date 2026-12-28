// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A mysql datasource's connection address is held to the credential rule every
 * driver's is: a login secret in its query string is refused at the write door,
 * withheld on read, kept by a save that does not touch it, and replaced by a
 * bound secret.
 *
 * The names are not taken from documentation. The last two blocks pin what the
 * clients' own config parsers make of each one, on the exact value the factory
 * hands them; no connection is opened anywhere in this file. When a client
 * upgrade turns one red, `CREDENTIAL_URL_QUERY_PARAMS` and its read-only
 * sibling in `@objectstack/spec` (`data/driver/common.zod.ts`) are what to
 * re-measure.
 */

import { describe, it, expect } from 'vitest';
// Pay the SQL driver's first load at collection, not inside a clocked `it()`
// (`check:test-source-alias`).
import '@objectstack/driver-sql';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { registerDatasourceAdminRoutes } from '../admin-routes.js';
import {
  DatasourceAdminService,
  type DatasourceAdminServiceConfig,
  type StoredDatasource,
} from '../datasource-admin-service.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { createGrantsEngine, createSessionAuthService, ENTITLED_CREDENTIAL } from './entitled-caller.fixture.js';

const BASE = 'mysql://app@db.internal:3306/app';
const IN_URL = 'secret-in-the-url';
const BOUND = 'secret-from-sys_secret';

/** The real admin service behind the real routes, over an in-memory record store. */
function mountDoor(seed: StoredDatasource[] = []) {
  const records = structuredClone(seed);
  const secrets = new Map<string, string>();
  const cfg: DatasourceAdminServiceConfig = {
    probe: async () => ({ ok: true }),
    listDatasourceRecords: async () => records,
    getDatasourceRecord: async (name) => records.find((r) => r.name === name),
    putDatasourceRecord: async (record) => {
      const at = records.findIndex((r) => r.name === record.name);
      if (at >= 0) records[at] = record;
      else records.push(record);
    },
    deleteDatasourceRecord: async () => {},
    writeSecret: async ({ value }) => {
      const ref = `sys_secret:${secrets.size + 1}`;
      secrets.set(ref, value);
      return ref;
    },
    readSecret: async (ref) => secrets.get(ref),
    countBoundObjects: async () => 0,
    listObjectsBoundTo: async () => [],
  };
  const service = new DatasourceAdminService(cfg);
  const authService = createSessionAuthService();
  const grantsEngine = createGrantsEngine();
  const server = new HonoHttpServer(0);
  registerDatasourceAdminRoutes(server, {
    getService: (name: string) =>
      name === 'auth' ? authService : name === 'objectql' || name === 'data' ? grantsEngine : service,
  } as never, '/api/v1');
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await server.getRawApp().fetch(new Request(`http://local/api/v1/datasources${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: ENTITLED_CREDENTIAL },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { records, secrets, call };
}

/** What `mysql2` resolves from the connection the factory hands it. */
async function mysqlResolved(spec: Record<string, unknown>): Promise<any> {
  const handle: any = await createDefaultDatasourceDriverFactory({ dev: false }).create({ name: 'm', driver: 'mysql', ...spec } as any);
  try {
    const knexClient = (handle.driver ?? handle).knex.client;
    return new knexClient.driver.ConnectionConfig(knexClient.connectionSettings);
  } finally {
    try { await handle.disconnect?.(); } catch { /* the pool was never opened */ }
  }
}

/** The options `MongoClient` resolves; its constructor parses and opens nothing. */
async function mongoResolved(url: string): Promise<any> {
  const handle: any = await createDefaultDatasourceDriverFactory({ dev: false }).create({ name: 'm', driver: 'mongodb', config: { url } } as any);
  try {
    return (handle.driver ?? handle).client.options;
  } finally {
    try { await handle.disconnect?.(); } catch { /* never connected */ }
  }
}

describe('POST /api/v1/datasources — a mysql address carries no login secret in its query', () => {
  it.each(['password', 'password1', 'passwordSha1'])('refuses `?%s=` with 400 and stores nothing', async (param) => {
    const { call, records } = mountDoor();
    const res = await call('POST', '', {
      name: 'orders', driver: 'mysql', schemaMode: 'external', external: {},
      config: { url: `${BASE}?${param}=${IN_URL}` },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DATASOURCE_ADMIN_ERROR');
    expect(JSON.stringify(res.body)).toContain(`?${param}=`);
    expect(JSON.stringify(res.body)).not.toContain(IN_URL);
    expect(records).toEqual([]);
  });

  it('accepts and serves an ordinary parameter as written', async () => {
    const { call } = mountDoor();
    const url = `${BASE}?charset=utf8mb4`;
    expect((await call('POST', '', {
      name: 'orders', driver: 'mysql', schemaMode: 'external', external: {}, config: { url },
    })).status).toBe(201);
    const read = await call('GET', '/orders');
    expect(read.body.data.datasource.config).toEqual({ url });
    expect(read.body.data.datasource.redactedConfigKeys).toEqual([]);
  });
});

describe('a mysql row stored before the rule', () => {
  const storedUrl = `${BASE}?charset=utf8mb4&password1=${IN_URL}`;
  const servedUrl = `${BASE}?charset=utf8mb4`;
  const row: StoredDatasource = { name: 'orders', driver: 'mysql', origin: 'runtime', config: { url: storedUrl } };

  it('is served without the secret, and the read names what it withheld', async () => {
    const read = await mountDoor([row]).call('GET', '/orders');
    expect(read.body.data.datasource.config).toEqual({ url: servedUrl });
    expect(read.body.data.datasource.redactedConfigKeys).toEqual(['url']);
    expect(JSON.stringify(read.body)).not.toContain(IN_URL);
  });

  it('is saved untouched with nothing lost and nothing refused', async () => {
    const { call, records } = mountDoor([row]);
    const served = (await call('GET', '/orders')).body.data.datasource.config;
    expect((await call('PATCH', '/orders', { label: 'Orders', config: served })).status).toBe(200);
    expect(records[0]).toMatchObject({ label: 'Orders', config: { url: storedUrl } });
    expect((await mysqlResolved({ config: records[0]!.config })).password).toBe(IN_URL);
  });

  it('moves to a bound secret: the migration names the remedy, and entering the secret in the form connects with it', async () => {
    const { call, records, secrets } = mountDoor([row]);
    const migrate = await call('POST', '/orders/migrate-credential');
    expect(migrate.body.data.result).toMatchObject({ name: 'orders', status: 'refused' });
    expect(migrate.body.data.result.remedy).toContain('?password1=');
    expect(records[0]!.config).toEqual({ url: storedUrl });

    // The secret typed into the form, over the config the form was served.
    const served = (await call('GET', '/orders')).body.data.datasource.config;
    expect((await call('PATCH', '/orders', { config: served, secret: { value: BOUND } })).status).toBe(200);
    const secret = secrets.get(records[0]!.external!.credentialsRef!);
    expect(secret).toBe(BOUND);
    expect((await mysqlResolved({ config: records[0]!.config, secret })).password).toBe(BOUND);
  });

  it('loses the secret in the address when the admin rewrites the address', async () => {
    const { call, records } = mountDoor([row]);
    const url = 'mysql://app@db2.internal:3306/app';
    expect((await call('PATCH', '/orders', { config: { url }, secret: { value: BOUND } })).status).toBe(200);
    expect(records[0]!.config).toEqual({ url });
    expect((await mysqlResolved({ config: records[0]!.config, secret: BOUND })).password).toBe(BOUND);
  });
});

describe('what the mysql client reads from the query, on each value the factory hands it', () => {
  // [parameter, resolved option, url alone, with TLS, with a bound secret]
  it.each([
    ['password', 'password', undefined, undefined, BOUND],
    ['password1', 'password', IN_URL, IN_URL, BOUND],
    ['password2', 'password2', IN_URL, IN_URL, IN_URL],
    ['password3', 'password3', IN_URL, IN_URL, IN_URL],
  ])('`?%s=`, read as `%s`', async (param, option, alone, tls, bound) => {
    const config = { url: `${BASE}?${param}=${IN_URL}` };
    expect((await mysqlResolved({ config }))[option]).toBe(alone);
    expect((await mysqlResolved({ config, ssl: { enabled: true } }))[option]).toBe(tls);
    expect((await mysqlResolved({ config, secret: BOUND }))[option]).toBe(bound);
  });

  it('`?passwordSha1=`, read as `passwordSha1`', async () => {
    const config = { url: `${BASE}?passwordSha1=${IN_URL}` };
    expect((await mysqlResolved({ config })).passwordSha1).toBe(IN_URL);
    expect((await mysqlResolved({ config, ssl: { enabled: true } })).passwordSha1).toBe(IN_URL);
  });
});

describe('what the mongodb client reads from the query beside the login', () => {
  it.each([
    ['proxyHost=p&proxyUsername=u&proxyPassword', 'proxyPassword'],
    ['tls=true&tlsCertificateKeyFilePassword', 'passphrase'],
    ['key', 'key'],
    ['passphrase', 'passphrase'],
  ])('`?%s=` becomes `%s`', async (query, option) => {
    expect((await mongoResolved(`mongodb://app@db.internal:27017/app?${query}=${IN_URL}`))[option]).toBe(IN_URL);
  });

  it('`authMechanismProperties` keeps the session token on the credentials', async () => {
    const options = await mongoResolved(`mongodb://app@db.internal:27017/app?authMechanismProperties=AWS_SESSION_TOKEN:${IN_URL}`);
    expect(options.credentials.mechanismProperties.AWS_SESSION_TOKEN).toBe(IN_URL);
  });
});
