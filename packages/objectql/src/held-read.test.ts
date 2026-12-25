// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `lockRows` on `find` / `findOne`: what reaches the driver, and what is
 * refused before anything does. What the lock then does to other writers is a
 * database's business: `body-held-read.integration.test.ts` (runtime) runs it on
 * SQLite, PostgreSQL and MySQL.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

const ORDER = 'held_order';
const REMOTE = 'held_remote';
const SYS = { isSystem: true } as const;

interface Sent { verb: string; where?: unknown; fields?: unknown; orderBy?: unknown; limit?: unknown; offset?: unknown; lock: boolean; tx: unknown }

/** Answers `{ id }` rows, in the order the statement asks for, and records each read. */
function driverOf(name: string, supports: Record<string, unknown>) {
  const sent: Sent[] = [];
  let rows: Array<{ id: string; rank: number }> = [];
  const read = (verb: string) => async (_object: string, ast: any, options: any) => {
    sent.push({ verb, where: ast.where, fields: ast.fields, orderBy: ast.orderBy, limit: ast.limit, offset: ast.offset, lock: options?.lockRows === true, tx: options?.transaction });
    const [key] = ast.orderBy ?? [];
    const answer = [...rows];
    if (key) answer.sort((a: any, b: any) => (a[key.field] < b[key.field] ? -1 : 1) * (key.order === 'desc' ? -1 : 1));
    return verb === 'findOne' ? answer[0] ?? null : answer.slice(0, ast.limit ?? undefined);
  };
  return {
    sent,
    setRows: (next: typeof rows) => { rows = next; },
    driver: {
      name, version: '0.0.0', supports,
      connect: async () => {}, disconnect: async () => {},
      find: read('find'), findOne: read('findOne'),
      beginTransaction: async () => ({ trx: name }), commit: async () => {}, rollback: async () => {},
    },
  };
}

describe('a read that holds its records', () => {
  let engine: ObjectQL;
  let main: ReturnType<typeof driverOf>;

  const boot = async (supports: Record<string, unknown> = { lockRows: true, transactions: true }) => {
    engine = new ObjectQL();
    main = driverOf('main', supports);
    main.setRows([{ id: 'a', rank: 3 }, { id: 'b', rank: 2 }, { id: 'c', rank: 1 }]);
    engine.registerDriver(main.driver as any, true);
    engine.registerDriver(driverOf('remote', { lockRows: true, transactions: true }).driver as any);
    await engine.init();
    const fields = { rank: { type: 'number', name: 'rank' } };
    engine.registry.registerObject({ name: ORDER, fields } as any);
    engine.registry.registerObject({ name: REMOTE, fields, datasource: 'remote' } as any);
    main.sent.length = 0;
  };
  beforeEach(() => boot());

  /** The repository a body is handed, inside a transaction. */
  const inTransaction = <T>(work: (api: any, context: any) => Promise<T>): Promise<T> =>
    engine.transaction(async (context: any) => work(engine.createContext(context), context), SYS as any) as Promise<T>;

  it('one record named by its id takes one statement', async () => {
    await inTransaction(async (api) => {
      await api.object(ORDER).findOne({ where: { id: 'a', rank: 3 }, lockRows: true });
      await api.object(ORDER).find({ where: { id: { $eq: 'a' } }, lockRows: true });
    });
    expect(main.sent.map(({ verb, lock, tx }) => ({ verb, lock, tx }))).toEqual([
      { verb: 'find', lock: true, tx: { trx: 'main' } },
      { verb: 'find', lock: true, tx: { trx: 'main' } },
    ]);
    expect(main.sent[0]!.where).toEqual({ id: 'a', rank: 3 });
  });

  it('several are chosen as the caller asks, locked in id order, and answered as the caller asks', async () => {
    const answer = await inTransaction((api) => api.object(ORDER).find({ orderBy: [{ field: 'rank' }], limit: 2, offset: 1, lockRows: true }));
    expect(main.sent).toMatchObject([
      { fields: ['id'], orderBy: [{ field: 'rank' }], limit: 2, offset: 1, lock: false },
      { fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }], where: { id: { $in: ['c', 'b'] } }, limit: undefined, offset: undefined, lock: true },
      { orderBy: [{ field: 'rank' }], limit: undefined, offset: undefined, lock: true },
    ]);
    expect((answer as any[]).map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });

  it('a read of nothing locks nothing', async () => {
    main.setRows([]);
    await expect(inTransaction((api) => api.object(ORDER).find({ lockRows: true }))).resolves.toEqual([]);
    await expect(inTransaction((api) => api.object(ORDER).findOne({ where: { rank: 9 }, lockRows: true }))).resolves.toBeNull();
    expect(main.sent.some((s) => s.lock)).toBe(false);
  });

  it('marks the read with the ids for the middleware chain, and no other read', async () => {
    const marks: unknown[] = [];
    engine.registerMiddleware(async (ctx: any, next: any) => { marks.push(ctx.recordHold); await next(); });
    await inTransaction(async (api) => {
      await api.object(ORDER).find({ limit: 3, lockRows: true });
      await api.object(ORDER).find({ lockRows: false });
      await api.object(ORDER).findOne({ where: { id: 'a' }, lockRows: null });
    });
    expect(marks).toEqual([undefined, { ids: ['a', 'b', 'c'] }, undefined, undefined]);
    expect(main.sent.slice(-2).some((s) => s.lock)).toBe(false);
  });

  const refusedWith = async (run: Promise<unknown>, code: string, status: number) => {
    await expect(run).rejects.toMatchObject({ code, status });
    expect(main.sent).toEqual([]);
  };

  it('is refused before any read without a transaction, and in one that has ended', async () => {
    await refusedWith(engine.find(ORDER, {}, { context: { isSystem: true }, lockRows: true }), 'PRECONDITION_REQUIRED', 428);
    let ended: any;
    await inTransaction(async (api) => { ended = api; });
    await refusedWith(ended.object(ORDER).find({ lockRows: true }), 'PRECONDITION_REQUIRED', 428);
  });

  it('is refused on an object no transaction covers', async () => {
    await refusedWith(inTransaction((api) => api.object(REMOTE).find({ lockRows: true })), 'PRECONDITION_REQUIRED', 428);
  });

  it('is refused on a driver that cannot lock', async () => {
    await boot({ transactions: true });
    await refusedWith(inTransaction((api) => api.object(ORDER).find({ lockRows: true })), 'NOT_IMPLEMENTED', 501);
  });

  it('is refused above 500 records, with none locked', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `n${i}`);
    await refusedWith(inTransaction((api) => api.object(ORDER).find({ where: { id: { $in: ids } }, lockRows: true })), 'VALIDATION_ERROR', 400);
    main.setRows(ids.map((id, rank) => ({ id, rank })));
    await expect(inTransaction((api) => api.object(ORDER).find({ lockRows: true }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(main.sent).toMatchObject([{ limit: 501, lock: false }]);
  });

  it('is no query key, and no option of the other verbs', async () => {
    await expect(engine.find(ORDER, { lockRows: true } as unknown as EngineQueryOptions)).rejects.toThrow(/lockRows/);
    await expect(inTransaction((api) => api.object(ORDER).count({ lockRows: true }))).rejects.toThrow(/lockRows/);
    await expect(inTransaction((api) => api.object(ORDER).find({ lockRows: 'wait' }))).rejects.toThrow(/lockRows/);
    expect(main.sent).toEqual([]);
  });
});
