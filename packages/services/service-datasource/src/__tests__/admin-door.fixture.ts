// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The datasource admin door over an in-memory record store, and what each
 * client's own config parser makes of the connection the factory hands it.
 */

import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { registerDatasourceAdminRoutes } from '../admin-routes.js';
import {
  DatasourceAdminService,
  type DatasourceAdminServiceConfig,
  type StoredDatasource,
} from '../datasource-admin-service.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { createGrantsEngine, createSessionAuthService, ENTITLED_CREDENTIAL } from './entitled-caller.fixture.js';

/** The real admin service behind the real routes, over an in-memory record store. */
export function mountDoor(seed: StoredDatasource[] = []) {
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
export async function mysqlResolved(spec: Record<string, unknown>): Promise<any> {
  const handle: any = await createDefaultDatasourceDriverFactory({ dev: false }).create({ name: 'm', driver: 'mysql', ...spec } as any);
  try {
    const knexClient = (handle.driver ?? handle).knex.client;
    return new knexClient.driver.ConnectionConfig(knexClient.connectionSettings);
  } finally {
    try { await handle.disconnect?.(); } catch { /* the pool was never opened */ }
  }
}

/** The options `MongoClient` resolves; its constructor parses and opens nothing. */
export async function mongoResolved(url: string, options?: Record<string, unknown>): Promise<any> {
  const handle: any = await createDefaultDatasourceDriverFactory({ dev: false }).create({ name: 'm', driver: 'mongodb', config: { url, ...(options ? { options } : {}) } } as any);
  try {
    return (handle.driver ?? handle).client.options;
  } finally {
    try { await handle.disconnect?.(); } catch { /* never connected */ }
  }
}
