// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Loaded here, not inside a case: the service imports it in a function body.
import '@objectstack/driver-sql';
import { describe, expect, it, vi } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { registerDatasourceAdminRoutes } from '../admin-routes.js';
import { DatasourceAdminService, type StoredDatasource } from '../datasource-admin-service.js';
import { saveDatasourceRecord } from '../datasource-record-save.js';
import { ENTITLED_CREDENTIAL, createGrantsEngine, createSessionAuthService } from './entitled-caller.fixture.js';

/**
 * Two edits of one datasource at the same time: the one the kernel's save
 * refuses answers `409 RESOURCE_CONFLICT`, as the same race does on `/meta`,
 * never a `400` that blames the request. Driven through the real route, the
 * real service and the real save of this package; the kernel's refusal is the
 * shape it was measured in on MySQL 8.0.
 */

const WAREHOUSE: StoredDatasource = {
  name: 'warehouse', driver: 'sqlite', origin: 'runtime', config: { filename: ':memory:' },
};

async function patchRefusedWith(refusal: Error) {
  const protocol = { saveMetaItem: async () => { throw refusal; } };
  const service = new DatasourceAdminService({
    probe: async () => ({ ok: true, latencyMs: 1 }),
    listDatasourceRecords: async () => [WAREHOUSE],
    getDatasourceRecord: async () => structuredClone(WAREHOUSE),
    putDatasourceRecord: (record, write) =>
      saveDatasourceRecord({ protocol, storedPackageOf: async () => 'com.example.app', record, write }),
    deleteDatasourceRecord: async () => {},
    writeSecret: async () => 'sys_secret://datasource/x#1',
    removeSecret: async () => {},
    countBoundObjects: async () => 0,
    listObjectsBoundTo: async () => [],
    registerPool: () => {},
  });
  const services: Record<string, unknown> = {
    auth: createSessionAuthService(), objectql: createGrantsEngine(), data: createGrantsEngine(), 'datasource-admin': service,
  };
  const server = new HonoHttpServer(0);
  registerDatasourceAdminRoutes(server, { getService: vi.fn((name: string) => services[name]) } as any, '/api/v1');
  const res = await server.getRawApp().fetch(new Request('http://local.test/api/v1/datasources/warehouse', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', authorization: ENTITLED_CREDENTIAL },
    body: JSON.stringify({ label: 'Renamed' }),
  }));
  return { status: res.status, error: ((await res.json()) as { error: { code: string; message: string } }).error };
}

describe('an edit that loses to another save of the same datasource', () => {
  it.each([
    ['the version check', Object.assign(new Error('datasource/warehouse has been modified since you loaded it.'),
      { code: 'METADATA_CONFLICT', status: 409 })],
    ['the history\'s unique key', Object.assign(new Error("Duplicate record refused on 'Metadata History': …"),
      { code: 'DUPLICATE_RECORD', status: 409, object: 'sys_metadata_history' })],
  ])('answers 409 in words about the datasource, refused by %s', async (_by, refusal) => {
    const { status, error } = await patchRefusedWith(refusal);
    expect([status, error.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    expect(error.message).toContain("Datasource 'warehouse' was changed by another save at the same time");
  });

  it('leaves every other refusal of the save as it was', async () => {
    const { status, error } = await patchRefusedWith(Object.assign(new Error('Duplicate record refused'),
      { code: 'DUPLICATE_RECORD', status: 409, object: 'sys_secret' }));
    expect([status, error.code, error.message]).toEqual([400, 'DATASOURCE_ADMIN_ERROR', 'Duplicate record refused']);
  });
});
