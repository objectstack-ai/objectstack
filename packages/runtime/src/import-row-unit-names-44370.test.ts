// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44370] An import cell may name a unit by its name, its symbol or, for an
 * organization's own unit, its label. The code is what is stored, the dry run
 * and the commit agree, and the write door still takes codes only. Read
 * through the public doors over a real {@link ObjectQL}, the real `sys_unit`
 * and SQLite.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { SysUnit } from '@objectstack/platform-objects/system';
import { RestServer } from '@objectstack/rest';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'item_44370';
const ITEM = {
  name: OBJECT, label: 'Item',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', type: 'text' as const },
    base_unit: { name: 'base_unit', type: 'text' as const, unitConfig: { unitMode: 'code' } },
    weight_unit: { name: 'weight_unit', type: 'text' as const },
    weight: { name: 'weight', type: 'number' as const, unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' } },
  },
};

let engine: ObjectQL;
let unitReadError: Error | undefined;
let tenantId: string | undefined = DEFAULT_ORGANIZATION_ID;
let findData: ReturnType<typeof vi.spyOn>;
let call: (path: string, body: unknown) => Promise<{ status: number; body: any }>;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(ITEM as any);
  engine.registry.registerObject(SysUnit as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);
  // The door reads the object's declaration through the protocol, which reads
  // the stored-metadata family: registered after the DDL, as a boot does.
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any);
  }
  const units = engine.getDriverForObject('sys_unit')!;
  const unit = (id: string, organization_id: string, code: string, label: string, dimension: string) =>
    units.create('sys_unit', { id, organization_id, code, label, dimension, ratio: 1, retired: false });
  await unit('u1', DEFAULT_ORGANIZATION_ID, 'BOX_12', 'Box of 12', 'count');
  await unit('u2', DEFAULT_ORGANIZATION_ID, 'PALLET_EU', 'Pallet', 'count');
  await unit('u4', DEFAULT_ORGANIZATION_ID, 'ROLL', 'Roll of 50', 'count');
  await unit('u3', 'org_other', 'PIECE_X', 'piece', 'count');
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const read = protocol.findData.bind(protocol);
  findData = vi.spyOn(protocol as any, 'findData').mockImplementation(async (request: any) => {
    if (unitReadError && request.object === 'sys_unit') throw unitReadError;
    return read(request);
  });
  const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', tenantId });
  rest.registerRoutes();
  call = async (path, body) => {
    const res: any = { header: () => res, status: (c: number) => { res._status = c; return res; }, json: (b: any) => { res._json = b; return res; } };
    await rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === path)!
      .handler({ params: { object: OBJECT }, body, query: {}, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
});
afterAll(async () => { await engine.destroy(); });

const importRows = async (rows: unknown[], extra: Record<string, unknown> = {}) =>
  (await call('/api/v1/data/:object/import', { format: 'json', rows, ...extra })).body;
const unitReads = () => findData.mock.calls.filter(([request]: any[]) => request.object === 'sys_unit').length;

describe('[#44370] an import cell names a unit', () => {
  it('"piece" and "H87" store the same code, and so do a symbol and an own label', async () => {
    const rows = [
      { title: 'name', base_unit: 'piece' },
      { title: 'code', base_unit: 'H87' },
      { title: 'own', base_unit: 'box of 12' },
      { title: 'pair', weight: 5, weight_unit: 'kg' },
    ];
    expect(await importRows(rows, { dryRun: true })).toMatchObject({ ok: 4, errors: 0 });
    expect(await engine.find(OBJECT, {})).toEqual([]);

    findData.mockClear();
    expect(await importRows(rows)).toMatchObject({ ok: 4, errors: 0 });
    expect(unitReads()).toBe(1);
    const stored = Object.fromEntries((await engine.find(OBJECT, {})).map((r: any) => [r.title, r.base_unit ?? r.weight_unit]));
    expect(stored).toEqual({ name: 'H87', code: 'H87', own: 'BOX_12', pair: 'KGM' });
  });

  it('a name of two units is refused with both codes, on the dry run and the commit alike', async () => {
    const rows = [{ title: 'two', base_unit: 'Pallet' }];
    const [dry] = (await importRows(rows, { dryRun: true })).results;
    expect(dry).toMatchObject({ ok: false, code: 'unit_ambiguous', field: 'base_unit' });
    expect(dry.error).toContain('(XPX, PALLET_EU)');
    expect((await importRows(rows)).results).toEqual([dry]);
  });

  it('a name of another dimension is refused by the engine, as a wrong code is', async () => {
    const [row] = (await importRows([{ title: 'metre', weight: 1, weight_unit: 'metre' }])).results;
    expect(row).toMatchObject({ ok: false, code: 'ERR_UNIT_CODE_UNKNOWN', field: 'weight_unit' });
  });

  it('a unit column in the match key matches by the code its name reads into', async () => {
    await importRows([{ title: 'keyed', base_unit: 'MTR' }]);
    const again = await importRows([{ title: 'keyed', base_unit: 'metre' }], { writeMode: 'upsert', matchFields: ['title', 'base_unit'] });
    expect(again).toMatchObject({ updated: 1, created: 0, errors: 0 });
  });

  it('a caller who may not read the organization\'s units writes codes only, and an own code is never read as a standard unit\'s name', async () => {
    unitReadError = Object.assign(new Error('no read'), { status: 403 });
    const report = await importRows(['ROLL', 'H87', 'roll', 'Pallet', 'kg'].map((base_unit) => ({ title: 'refused read', base_unit })));
    unitReadError = undefined;
    expect(report.results.map((r: any) => [r.ok, r.code])).toEqual([
      [true, undefined], [true, undefined], ...Array(3).fill([false, 'ERR_UNIT_CODE_UNKNOWN']),
    ]);
    const stored = await engine.find(OBJECT, { where: { title: 'refused read' } });
    expect(stored.map((r: any) => r.base_unit).sort()).toEqual(['H87', 'ROLL']);
  });

  it('the organization\'s units are read only in the scope of the organization the rows are stored under; with none named, nothing is read and a cell is a code', async () => {
    findData.mockClear();
    await importRows([{ title: 'scoped', base_unit: 'Box of 12' }]);
    const [request] = findData.mock.calls.map(([r]: any[]) => r).filter((r: any) => r.object === 'sys_unit');
    expect(request.query.where).toEqual({ organization_id: DEFAULT_ORGANIZATION_ID });

    findData.mockClear();
    tenantId = undefined;
    const report = await importRows(['ROLL', 'H87', 'piece'].map((base_unit) => ({ title: 'no scope', base_unit })));
    tenantId = DEFAULT_ORGANIZATION_ID;
    expect(unitReads()).toBe(0);
    expect(report.results.map((r: any) => r.ok)).toEqual([true, true, false]);
    const stored = await engine.find(OBJECT, { where: { title: 'no scope' } });
    expect(stored.map((r: any) => r.base_unit).sort()).toEqual(['H87', 'ROLL']);
  });

  it('a failed read of the organization\'s units fails the row, never guesses the standard unit', async () => {
    unitReadError = new Error('connection lost');
    const report = await importRows([{ title: 'guess', base_unit: 'Pallet' }, { title: 'code', base_unit: 'XPX' }]);
    unitReadError = undefined;
    expect(report.results.map((r: any) => r.ok)).toEqual([false, true]);
  });

  it('the write door still takes a code only', async () => {
    expect(await call('/api/v1/data/:object', { title: 'door', base_unit: 'piece' }))
      .toMatchObject({ status: 400, body: { code: 'ERR_UNIT_CODE_UNKNOWN' } });
  });
});
