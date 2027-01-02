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
    await refusedWith(inTransaction((api) => api.object(REMOTE).find({ lockRows: true })), 'NOT_IMPLEMENTED', 501);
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

  describe('[#48213] on a driver that holds rows only inside a short transaction', () => {
    const SHORT = { transactionsUnsupported: true, shortTransactions: true, lockRowsInShortTransaction: true };
    /** `ctx.api.transaction` of a body. `engine.transaction()` opens no short one. */
    const inShortUnit = <T>(work: (api: any) => Promise<T>): Promise<T> => engine.createContext(SYS as any).transaction(work) as Promise<T>;
    const lockOn = (api: any, object = ORDER) => api.object(object).findOne({ where: { id: 'a' }, lockRows: true });
    const bootShort = async (supports: Record<string, unknown> = SHORT) => {
      await boot(supports);
      let units = 0;
      (main.driver as any).beginShortTransaction = async () => ({ unit: units += 1 });
    };
    beforeEach(() => bootShort());

    it('is answered inside an open one, over both faces of ctx.api.transaction', async () => {
      await inShortUnit((api) => lockOn(api));
      const { ctx, handle } = (await engine.createContext(SYS as any).beginTransaction())!;
      await lockOn(ctx);
      await ctx.commitTransaction(handle);
      expect(main.sent).toMatchObject([{ lock: true, tx: { unit: 1 } }, { lock: true, tx: { unit: 2 } }]);
    });

    it('is refused with none open, engine.transaction() included, and says what opens one', async () => {
      const api = engine.createContext(SYS as any);
      await refusedWith(lockOn(api), 'NOT_IMPLEMENTED', 501);
      await refusedWith(inTransaction((inner) => lockOn(inner)), 'NOT_IMPLEMENTED', 501);
      const { message } = await lockOn(api).catch((error: Error) => error);
      expect(message).toContain('ctx.api.transaction()');
      expect(message).toContain('atomic batch');
      expect(message).not.toContain('engine.transaction()');
    });

    it('is refused in one that has ended, whoever hands its handle in', async () => {
      let ended: any;
      await inShortUnit(async (api) => { ended = api; });
      await refusedWith(lockOn(ended), 'NOT_IMPLEMENTED', 501);
      const unit = (await engine.createContext(SYS as any).beginTransaction())!;
      await unit.ctx.commitTransaction(unit.handle);
      await refusedWith(engine.find(ORDER, { transaction: unit.handle } as unknown as EngineQueryOptions, { context: SYS, lockRows: true }), 'NOT_IMPLEMENTED', 501);
    });

    it('is refused for an object on another datasource, whichever bit its driver declares', async () => {
      await refusedWith(inShortUnit((api) => lockOn(api, REMOTE)), 'NOT_IMPLEMENTED', 501);
      engine.registerDriver(driverOf('second', SHORT).driver as any);
      engine.registry.registerObject({ name: 'held_second', fields: {}, datasource: 'second' } as any);
      await refusedWith(inShortUnit((api) => lockOn(api, 'held_second')), 'NOT_IMPLEMENTED', 501);
      await expect(inShortUnit((api) => lockOn(api, 'held_second'))).rejects.toThrow(/outside the default datasource/);
    });

    it('asks the middleware chain about the records, and keeps the limit of 500', async () => {
      engine.registerMiddleware(async (ctx: any, next: any) => {
        if (ctx.recordHold) throw Object.assign(new Error(`may not edit ${ctx.recordHold.ids}`), { code: 'PERMISSION_DENIED', status: 403 });
        await next();
      });
      await refusedWith(inShortUnit((api) => lockOn(api)), 'PERMISSION_DENIED', 403);
      const ids = Array.from({ length: 501 }, (_, i) => `n${i}`);
      await refusedWith(inShortUnit((api) => api.object(ORDER).find({ where: { id: { $in: ids } }, lockRows: true })), 'VALIDATION_ERROR', 400);
    });

    it('switched off, the refusal is the one of a driver that cannot lock, word for word', async () => {
      await bootShort({ transactionsUnsupported: true });
      await expect(lockOn(engine.createContext(SYS as any))).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED', status: 501,
        message: `Cannot lock the rows of "${ORDER}": its driver (main) does not declare supports.lockRows, so it would `
          + 'read them unlocked. Drop lockRows, or keep this object on a driver that can lock rows.',
      });
    });

    describe('in the hooks of a save', () => {
      const LINE = 'held_line';
      let outcome: unknown[];
      const hookOn = (event: string, object: string, body: (ctx: any) => Promise<unknown>) =>
        engine.registerHook(event, async (ctx: any) => {
          outcome.push(await body(ctx).then(() => 'held', (error: any) => error.reason ?? error));
        }, { object });
      const save = (api: any = engine.createContext(SYS as any), object = LINE) => api.object(object).insert({ name: 'n' });

      beforeEach(() => {
        outcome = [];
        (main.driver as any).create = async (_object: string, data: any) => ({ id: 'new', ...data });
        for (const name of [LINE, 'held_note']) engine.registry.registerObject({ name, fields: { name: { type: 'text', name: 'name' } } } as any);
      });

      it('a before hook of a single save is refused, with a transaction of its own too: that one ends before the save', async () => {
        hookOn('beforeInsert', LINE, (ctx) => lockOn(ctx.api));
        hookOn('beforeInsert', LINE, (ctx) => ctx.api.transaction((tx: any) => lockOn(tx)));
        hookOn('beforeInsert', LINE, async (ctx) => {
          const unit = await ctx.api.beginTransaction();
          try { await lockOn(unit.ctx); } finally { await unit.ctx.rollbackTransaction(unit.handle); }
        });
        await save();
        expect(outcome).toEqual(['no-short-transaction', 'ends-before-save', 'ends-before-save']);
        expect(main.sent.some((s) => s.lock)).toBe(false);
      });

      it('a before hook of a save inside ctx.api.transaction is answered, and joins it', async () => {
        hookOn('beforeInsert', LINE, (ctx) => lockOn(ctx.api));
        hookOn('beforeInsert', LINE, (ctx) => ctx.api.transaction((tx: any) => lockOn(tx)));
        await inShortUnit((api) => save(api));
        expect(outcome).toEqual(['held', 'held']);
        expect(main.sent.filter((s) => s.lock)).toMatchObject([{ tx: { unit: 1 } }, { tx: { unit: 1 } }]);
      });

      it('knows each hook body as its own: what runs beside it, or after it was not awaited, is judged by itself', async () => {
        let opened!: () => void;
        const isOpen = new Promise<void>((done) => { opened = done; });
        let close!: () => void;
        const mayClose = new Promise<void>((done) => { close = done; });
        hookOn('beforeInsert', LINE, (ctx) => ctx.api.transaction(async (tx: any) => {
          opened();
          await mayClose;
          // Work that was started and joined again is still this hook's.
          await Promise.all([lockOn(tx), new Promise((done) => { setImmediate(done); })]);
        }));
        const saving = save();
        await isOpen;
        await expect(inShortUnit((api) => lockOn(api))).resolves.toMatchObject({ id: 'a' });
        hookOn('beforeInsert', 'held_note', (ctx) => lockOn(ctx.api));
        await inShortUnit((api) => save(api, 'held_note'));
        close();
        await saving;
        expect(outcome).toEqual(['held', 'ends-before-save']);
        await expect(inShortUnit((api) => lockOn(api))).resolves.toMatchObject({ id: 'a' });
      });

      it('a driver with row locks answers a before hook in its own transaction as it did', async () => {
        await boot();
        (main.driver as any).create = async (_object: string, data: any) => ({ id: 'new', ...data });
        engine.registry.registerObject({ name: LINE, fields: { name: { type: 'text', name: 'name' } } } as any);
        hookOn('beforeInsert', LINE, (ctx) => ctx.api.transaction((tx: any) => lockOn(tx)));
        await save();
        expect(outcome).toEqual(['held']);
        expect(main.sent.filter((s) => s.lock)).toHaveLength(1);
      });

      it('an after hook may open one: its record is written already', async () => {
        hookOn('afterInsert', LINE, (ctx) => ctx.api.transaction((tx: any) => lockOn(tx)));
        await save();
        expect(outcome).toEqual(['held']);
      });

      it('a write that a before hook makes in its own transaction is covered by it, and so is the hook of that write', async () => {
        hookOn('beforeInsert', 'held_note', (ctx) => lockOn(ctx.api));
        hookOn('beforeInsert', LINE, (ctx) => ctx.api.transaction((tx: any) => save(tx, 'held_note')));
        await save();
        expect(outcome).toEqual(['held', 'held']);
      });
    });
  });
});
