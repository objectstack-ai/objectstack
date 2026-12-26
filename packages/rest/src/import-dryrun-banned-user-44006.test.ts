// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44006] An import's dry run refuses the update that hands a record to a
 * banned user, as the import itself refuses it.
 *
 * The import resolves a user cell to a user, banned or not, so the ban is the
 * engine's to answer: `reference_user_banned`. The engine's preview asked for
 * the references of a row it would create only, so an update row passed the
 * dry run and failed the import.
 *
 * Every case runs both halves against one live engine (driver-sql on SQLite,
 * with a provisioned `sys_metadata`, which the cell coercion reads the object
 * from) and compares them.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

const USER = {
  name: 'sys_user', label: 'User', systemFields: false, nameField: 'name',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    banned: { name: 'banned', type: 'boolean' as const, label: 'Banned' },
    ban_expires: { name: 'ban_expires', type: 'datetime' as const, label: 'Ban Expires' },
  },
};

const TICKET = {
  name: 'bu_ticket', label: 'Ticket', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    code: { name: 'code', type: 'text' as const, label: 'Code' },
    title: { name: 'title', type: 'text' as const, label: 'Title' },
    assignee: { name: 'assignee', type: 'lookup' as const, label: 'Assignee', reference: 'sys_user' },
  },
};

function makeRes() {
  const res: any = {
    write: () => true, end: () => {}, header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

async function boot() {
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const engine = new ObjectQL();
  liveEngines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [USER, TICKET, SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  await engine.syncSchemas();
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import');
  const imp = async (body: Record<string, unknown>) => {
    const res = makeRes();
    await route!.handler({ params: { object: TICKET.name }, body: { format: 'json', matchFields: ['code'], ...body } } as any, res);
    return res._json;
  };
  await engine.insert('sys_user', { id: 'u_ann', name: 'Ann' });
  await engine.insert('sys_user', { id: 'u_bob', name: 'Bob', banned: true });
  return { engine, driver, imp };
}

/** One row's report without its id, which a dry run cannot know for a row it would create. */
const verdicts = (summary: any) => summary.results.map(({ ok, action, field, code, error }: any) => ({ ok, action, field, code, error }));

describe('[#44006] import dry run == real import, for an update that names a banned user', () => {
  it.each(['update', 'upsert'])('writeMode %s: refused by both, with one code and field', async (writeMode) => {
    const { engine, imp } = await boot();
    await engine.insert(TICKET.name, { id: 't1', code: 'T-1', assignee: 'u_ann' });
    await engine.insert(TICKET.name, { id: 't2', code: 'T-2' });
    const rows = [{ code: 'T-1', assignee: 'Bob' }, { code: 'T-2', assignee: 'Ann' }];

    const dry = await imp({ rows, writeMode, dryRun: true });
    expect(dry).toMatchObject({ dryRun: true, total: 2, ok: 1, errors: 1, updated: 1 });
    expect(dry.results[0]).toMatchObject({ ok: false, action: 'failed', field: 'assignee', code: 'reference_user_banned' });
    expect((await engine.findOne(TICKET.name, { where: { id: 't2' } }))?.assignee ?? null).toBeNull();

    const real = await imp({ rows, writeMode });
    expect(verdicts(dry)).toEqual(verdicts(real));
    expect((await engine.findOne(TICKET.name, { where: { id: 't1' } }))?.assignee).toBe('u_ann');
  });

  it('a banned user the record already holds is accepted by both', async () => {
    const { engine, imp } = await boot();
    await engine.insert(TICKET.name, { id: 't1', code: 'T-1', assignee: 'u_bob' }, { context: { isSystem: true } } as any);
    const rows = [{ code: 'T-1', assignee: 'Bob', title: 'renamed' }];
    const dry = await imp({ rows, writeMode: 'update', dryRun: true });
    expect(dry).toMatchObject({ ok: 1, errors: 0, updated: 1 });
    expect(verdicts(dry)).toEqual(verdicts(await imp({ rows, writeMode: 'update' })));
  });

  it('200 update rows: a user the record already holds is not read again, a new one costs its row two reads', async () => {
    const { engine, driver, imp } = await boot();
    const codes = Array.from({ length: 200 }, (_, i) => `T-${i}`);
    for (const code of codes) await engine.insert(TICKET.name, { id: code, code, assignee: 'u_ann' });
    await engine.insert('sys_user', { id: 'u_cid', name: 'Cid' });
    const reads = [vi.spyOn(driver, 'find'), vi.spyOn(driver, 'findOne')];
    const userReads = async (assignee?: string) => {
      for (const spy of reads) spy.mockClear();
      const dry = await imp({ rows: codes.map((code) => ({ code, title: 'x', ...(assignee ? { assignee } : {}) })), writeMode: 'update', dryRun: true });
      expect(dry).toMatchObject({ ok: 200, errors: 0 });
      const calls = reads.flatMap((spy) => spy.mock.calls);
      return { users: calls.filter(([object]) => object === 'sys_user').length, all: calls.length };
    };
    const [none, held, changed] = [await userReads(), await userReads('Ann'), await userReads('Cid')];
    expect(none.users).toBe(0);
    // Resolving the cell's name to a user: once for the file.
    expect(held.users).toBeLessThanOrEqual(2);
    // The caller's read of the user, then the elevated read of its ban, as on the write.
    expect(changed.users).toBeLessThanOrEqual(2 + 2 * codes.length);
    expect(changed.all - held.all).toBeLessThanOrEqual(2 * codes.length);
  });
});
