// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45166] An update or upsert import whose match key no row can carry is
 * refused before any row. Such a key was blank on every row, so each run of an
 * upsert created all of them again and answered `200` with no error.
 *
 * Through the real `POST /data/:object/import` route over a real `SqlDriver`
 * (better-sqlite3 `:memory:`).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const TASK = 'pm_task_45166';
const object = {
  name: TASK, label: 'Task', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    code: { name: 'code', type: 'text' as const, label: 'Code' },
    title: { name: 'title', type: 'text' as const, label: 'Title' },
    region: { name: 'region', type: 'text' as const, label: 'Region' },
  },
};
const FIELDS = [{ source: 'Code', target: 'code' }, { source: 'Title', target: 'title' }];
const CSV = 'Code,Title\nT-1,new title\nT-2,second';
const COLUMNS = { Code: 'code', Title: 'title' };

async function boot() {
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  engine.registry.registerObject(object as any);
  await engine.syncSchemas();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import') as any;
  await engine.insert(TASK, { id: 't1', code: 'T-1', title: 'old title' });
  const importInto = async (body: Record<string, unknown>) => {
    const res: any = {
      write: () => true, end: () => {}, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: unknown) => { res._json = json; return res; },
    };
    await route.handler({ params: { object: TASK }, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const nameMapping = (name: string, over: Record<string, unknown>) => engine.registry.registerItem('mapping', {
    name, label: name, sourceFormat: 'csv', targetObject: TASK, mode: 'upsert',
    fieldMapping: FIELDS.map((f) => ({ ...f, transform: 'none' })), ...over,
  } as any, 'name' as any);
  const stored = async () => (await engine.find(TASK, { orderBy: [{ field: 'code', order: 'asc' }] }))
    .map((r: any) => `${r.code} ${r.title}`);
  return { engine, importInto, nameMapping, stored };
}

describe('[#45166] an import whose match key no row can carry', () => {
  let ctx: Awaited<ReturnType<typeof boot>>;
  beforeEach(async () => { ctx = await boot(); });
  afterEach(async () => { vi.restoreAllMocks(); await ctx.engine.destroy(); });

  const refused = async (body: Record<string, unknown>, ...said: string[]) => {
    for (const run of [{ dryRun: true }, {}]) {
      const res = await ctx.importInto({ ...body, ...run });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_REQUEST');
      for (const words of said) expect(res.body.error).toContain(words);
    }
    expect(await ctx.stored()).toEqual(['T-1 old title']);
  };
  const upsertsTwice = async (body: Record<string, unknown>) => {
    expect((await ctx.importInto(body)).body).toMatchObject({ created: 1, updated: 1, errors: 0 });
    expect((await ctx.importInto(body)).body).toMatchObject({ created: 0, updated: 2, errors: 0 });
    expect(await ctx.stored()).toEqual(['T-1 new title', 'T-2 second']);
  };

  const inline = (over: Record<string, unknown>) => ({ format: 'csv', csv: CSV, mapping: COLUMNS, writeMode: 'upsert', ...over });

  it.each([
    ['a name that is no field', ['kode'], 'names "kode", which is no field of'],
    ['such a name beside a good one', ['code', 'kode'], 'names "kode", which is no field of'],
    ['such a name in a later key set', [['code'], ['kode', 'reg']], 'names "kode", "reg", which are no fields of'],
    ['a field no column fills', ['region'], 'names "region", but no column of this import fills it'],
    ['the id, which no column fills', ['id'], 'names "id", but no column of this import fills it'],
    ['such a field beside a good one', ['code', 'region'], 'Map a column to "region"'],
  ])('matchFields: %s', async (_label, matchFields, said) => {
    await refused(inline({ matchFields }), 'matchFields names ', said);
    await refused(inline({ matchFields, writeMode: 'update' }), said);
  });

  it('JSON rows: a name that is no field is refused; a field they leave out is blank on each row, as today', async () => {
    const rows = [{ code: 'T-1', title: 'new title' }, { code: 'T-2', title: 'second' }];
    await refused({ format: 'json', rows, writeMode: 'upsert', matchFields: ['kode'] }, 'names "kode"');
    const res = await ctx.importInto({ format: 'json', rows, writeMode: 'upsert', matchFields: ['region'], dryRun: true });
    expect(res.body).toMatchObject({ created: 2, errors: 0 });
  });

  it('a saved mapping: its own upsertKey, a column its file does not have, and the request\'s key', async () => {
    ctx.nameMapping('bad_name', { upsertKey: ['kode'] });
    ctx.nameMapping('not_written', { upsertKey: ['region'] });
    ctx.nameMapping('no_column', { upsertKey: ['region'], fieldMapping: [...FIELDS, { source: 'Region', target: 'region' }].map((f) => ({ ...f, transform: 'none' })) });
    ctx.nameMapping('good', { upsertKey: ['code'] });
    const by = (mappingName: string, over = {}) => ({ format: 'csv', csv: CSV, mappingName, ...over });
    await refused(by('bad_name'), 'Mapping "bad_name" upsertKey names "kode", which is no field of');
    await refused(by('not_written'), 'Mapping "not_written" upsertKey names "region", but no column');
    await refused(by('no_column'), 'Mapping "no_column" upsertKey names "region", but no column');
    await refused(by('good', { matchFields: ['kode'] }), 'matchFields names "kode"');
    const json = { mappingName: 'not_written_json', format: 'json', rows: [{ Code: 'T-1', Title: 'new title' }] };
    ctx.nameMapping('not_written_json', { upsertKey: ['region'], sourceFormat: 'json' });
    await refused(json, 'upsertKey names "region", but no column');
    await upsertsTwice(by('good'));
  });

  it.each([
    ['a join', { source: ['Area', 'Zone'], target: 'region', transform: 'join' }],
    ['a split', { source: 'Area', target: ['region'], transform: 'split' }],
    ['a map', { source: 'Area', target: 'region', transform: 'map', params: { valueMap: { E: 'EU' } } }],
    ['a blank constant', { source: 'Code', target: 'region', transform: 'constant', params: { value: '' } }],
  ])('a saved mapping that fills the key by %s of nothing', async (_label, entry) => {
    const fieldMapping = [...FIELDS.map((f) => ({ ...f, transform: 'none' })), entry];
    ctx.nameMapping('nothing', { upsertKey: ['region'], fieldMapping });
    await refused({ format: 'csv', csv: CSV, mappingName: 'nothing' }, 'upsertKey names "region", but no column');
    // One of its columns is there, if only by a template's header, so a blank is the row's own.
    if (entry.transform === 'constant') return;
    const csv = 'Code,Title,Area *\nT-1,new title,\nT-2,second,';
    expect((await ctx.importInto({ format: 'csv', csv, mappingName: 'nothing', dryRun: true })).body).toMatchObject({ created: 2, errors: 0 });
  });

  it('a key a mapping fills itself, and one the file does fill, still match', async () => {
    ctx.nameMapping('constant', {
      upsertKey: ['code', 'region'],
      fieldMapping: [
        ...FIELDS.map((f) => ({ ...f, transform: 'none' })),
        { source: 'Code', target: 'region', transform: 'constant', params: { value: 'EU' } },
      ],
    });
    await ctx.engine.update(TASK, { region: 'EU' }, { where: { id: 't1' } });
    await upsertsTwice({ format: 'csv', csv: CSV, mappingName: 'constant' });
  });

  it('a field `blankKeyFields` lists may be blank on every row, but not the whole key', async () => {
    const blank = { source: 'Code', target: 'region', transform: 'constant', params: { value: '' } };
    const fieldMapping = [...FIELDS.map((f) => ({ ...f, transform: 'none' })), blank];
    ctx.nameMapping('general', { upsertKey: ['code', 'region'], blankKeyFields: ['region'], fieldMapping });
    await upsertsTwice({ format: 'csv', csv: CSV, mappingName: 'general' });
  });

  it('`blankKeyFields` does not let through a key nothing fills, or another field nothing fills', async () => {
    const blank = { source: 'Code', target: 'region', transform: 'constant', params: { value: '' } };
    const fieldMapping = [...FIELDS.map((f) => ({ ...f, transform: 'none' })), blank];
    ctx.nameMapping('whole', { upsertKey: ['region'], blankKeyFields: ['region'], fieldMapping });
    await refused({ format: 'csv', csv: CSV, mappingName: 'whole' }, 'upsertKey names "region", but no column');
    ctx.nameMapping('other', { upsertKey: ['code', 'id', 'region'], blankKeyFields: ['region'], fieldMapping });
    await refused({ format: 'csv', csv: CSV, mappingName: 'other' }, 'upsertKey names "id", but no column');
  });

  it('a blank key keeps its answer: one row, a whole column, ordered key sets, skipBlankMatchKey', async () => {
    const created = await ctx.importInto(inline({ csv: 'Code,Title\nT-1,new title\n,no code', matchFields: ['code'] }));
    expect(created.body).toMatchObject({ created: 1, updated: 1, errors: 0 });
    const column = await ctx.importInto(inline({ csv: 'Code,Title\n,one\n,two', matchFields: ['code'], dryRun: true }));
    expect(column.body).toMatchObject({ created: 2, errors: 0 });
    ctx.nameMapping('split', {
      upsertKey: ['region'],
      fieldMapping: [{ source: 'Code', target: ['code', 'region'], transform: 'split', params: { separator: '/' } }],
    });
    const parts = await ctx.importInto({ format: 'csv', csv: CSV, mappingName: 'split', dryRun: true });
    expect(parts.body).toMatchObject({ created: 2, errors: 0 });
    const sets = await ctx.importInto(inline({ matchFields: [['region'], ['id']], dryRun: true }));
    expect(sets.body).toMatchObject({ errors: 2 });
    const skipped = await ctx.importInto(inline({ matchFields: ['region'], skipBlankMatchKey: true, dryRun: true }));
    expect(skipped.body).toMatchObject({ skipped: 2, created: 0, errors: 0 });
  });

  it('an insert import is not judged, and neither is one without rows', async () => {
    expect((await ctx.importInto(inline({ writeMode: 'insert', matchFields: ['kode'], dryRun: true }))).status).toBe(200);
    expect((await ctx.importInto(inline({ csv: 'Code,Title', matchFields: ['region'], dryRun: true }))).status).toBe(200);
  });
});
