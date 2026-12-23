// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44000] `POST /datasources/:name/external/tables/:remote/import` for a table
 * whose object name an object already holds.
 *
 * The route answered `201` for `Sales.Customers` after `dbo.Customers`, and the
 * one object left read the second table. It now relays the service's refusal
 * with its reason, and still answers `201` when the same table is imported
 * again. The service under the route is the REAL `ExternalDatasourceService`
 * over a store that keeps what it saves, driven through the real
 * `HonoHttpServer`.
 */

import { describe, it, expect } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { ExternalDatasourceService } from '@objectstack/service-datasource';
import { registerExternalDatasourceRoutes } from './external-datasource-routes.js';

const COLUMNS = [
  { name: 'id', type: 'int', nullable: false, primaryKey: true },
  { name: 'email', type: 'nvarchar', nullable: true, primaryKey: false },
];

/** A SQL Server listing: one table name in two schemas. */
const LISTING = {
  dialect: 'mssql',
  introspectedAt: '2026-12-23T00:00:00.000Z',
  tables: {
    'dbo.Customers': { name: 'dbo.Customers', columns: COLUMNS },
    'Sales.Customers': { name: 'Sales.Customers', columns: COLUMNS },
  },
};

function mount() {
  const store = new Map<string, any>();
  const service = new ExternalDatasourceService({
    introspect: async () => LISTING as any,
    getDatasource: async (name: string) => ({ name, schemaMode: 'external' as const }),
    getObject: async (name: string) => store.get(name),
    listObjects: async () => [...store.values()],
    persistObject: async (name: string, definition: Record<string, unknown>) => {
      store.set(name, definition);
    },
  });
  const server = new HonoHttpServer(0);
  registerExternalDatasourceRoutes(
    server,
    {
      getService: (name: string) => {
        if (name === 'external-datasource') return service;
        throw new Error(`no service: ${name}`);
      },
    } as any,
    '/api/v1',
    { resolveExecutionContext: async () => ({ userId: 'u_admin', systemPermissions: ['manage_platform_settings', 'manage_metadata'] }) },
  );
  const app = server.getRawApp();
  const importTable = async (body: Record<string, unknown>) => {
    const res = await app.fetch(
      new Request('http://local/api/v1/datasources/erp/external/tables/Customers/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return { importTable, store };
}

describe('importing a table whose object name is taken', () => {
  it('answers 400 with the bound table and the reason, and keeps the object', async () => {
    const { importTable, store } = mount();
    expect((await importTable({ remoteSchema: 'dbo' })).status).toBe(201);

    const refused = await importTable({ remoteSchema: 'Sales' });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      details: { reason: 'object_name_taken', object: 'customers', boundTo: { datasource: 'erp', table: 'dbo.Customers' } },
    });
    expect(refused.body.error.message).toContain("reads remote table 'dbo.Customers' on datasource 'erp'");
    expect(refused.body.error.message).toContain('(`name`)');
    expect(store.get('customers').external).toMatchObject({ remoteSchema: 'dbo', remoteName: 'Customers' });
  });

  it('answers 201 for the way out, and for the same table again', async () => {
    const { importTable, store } = mount();
    expect((await importTable({ remoteSchema: 'dbo' })).status).toBe(201);
    expect((await importTable({ remoteSchema: 'Sales', name: 'sales_customers' })).status).toBe(201);
    expect((await importTable({ remoteSchema: 'dbo' })).status).toBe(201);
    expect([...store.keys()]).toEqual(['customers', 'sales_customers']);
  });
});
