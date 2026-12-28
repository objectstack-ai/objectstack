// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-18] An execution context built without a zone gets
 * its organization's before anything reads a day under it.
 *
 * Two halves: the rule itself (`completeContextTimezone`, over a stub of the
 * settings service's `getMany` / `get`), and where the engine applies it, seen
 * at the slot (who was asked for), at a middleware (`opCtx.context`) and at the
 * driver (the lowered `where`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveUnitOf } from '@objectstack/core';
import type { EngineAggregateOptions, EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { CONTEXT_TIMEZONE_SLOT, completeContextTimezone, filterNamesADay, objectNamesADay } from './context-timezone.js';
import { ObjectQL } from './engine.js';

const EAST = 'Asia/Shanghai';
const WEST = 'America/New_York';
const ctx = (context: Record<string, unknown>) => context as unknown as ExecutionContext;

describe('completeContextTimezone', () => {
  /** `org_east` set a zone; the deployment's default is New York; `org_utc` chose UTC. */
  const settings = () => {
    const zoneOf = (scope?: { tenantId?: string }) =>
      ({ org_east: EAST, org_utc: 'UTC' } as Record<string, string>)[scope?.tenantId ?? ''] ?? WEST;
    return {
      get: vi.fn(async (_ns: string, key: string, scope?: { tenantId?: string }) => ({ value: key === 'timezone' ? zoneOf(scope) : undefined })),
      getMany: vi.fn(async (_ns: string, keys: string[], scope?: { tenantId?: string }) =>
        Object.fromEntries(keys.map((key) => [key, { value: key === 'timezone' ? zoneOf(scope) : undefined }]))),
    };
  };

  it("reads the organization's zone, and the deployment's when there is no organization or it set none", async () => {
    for (const [tenantId, zone] of [['org_east', EAST], ['org_other', WEST], [undefined, WEST]] as const) {
      for (const who of [{ userId: 'u' }, { isSystem: true }]) {
        const given = ctx({ ...who, ...(tenantId ? { tenantId } : {}) });
        const completed = await completeContextTimezone(given, { ql: {}, settings: settings() });
        expect(completed, JSON.stringify(given)).toEqual({ ...given, timezone: zone });
        expect(given.timezone, 'the argument is not written to').toBeUndefined();
      }
    }
  });

  it('returns the same object, and reads nothing, for a carried zone, an anonymous caller and a host without settings', async () => {
    const service = settings();
    for (const given of [ctx({ userId: 'u', timezone: 'Europe/Paris' }), ctx({ userId: 'u', timezone: 'UTC' }), ctx({}), ctx({ tenantId: 'org_east' }), undefined]) {
      expect(await completeContextTimezone(given, { ql: {}, settings: service })).toBe(given);
    }
    const member = ctx({ userId: 'u', tenantId: 'org_east' });
    expect(await completeContextTimezone(member, { ql: {}, settings: undefined })).toBe(member);
    expect(service.getMany).not.toHaveBeenCalled();
    expect(service.get).not.toHaveBeenCalled();
  });

  it('returns the same object for UTC, and when the zone cannot be read', async () => {
    const utc = ctx({ userId: 'u', tenantId: 'org_utc' });
    expect(await completeContextTimezone(utc, { ql: {}, settings: settings() })).toBe(utc);
    const failing = { get: async () => { throw new Error('down'); }, getMany: async () => { throw new Error('down'); } };
    const member = ctx({ userId: 'u', tenantId: 'org_east' });
    expect(await completeContextTimezone(member, { ql: { find: async () => { throw new Error('down'); } }, settings: failing })).toBe(member);
  });
});

it('filterNamesADay: a bare day, padded or not, and a placeholder; nothing else', () => {
  for (const names of [
    { at: { $gte: '2026-07-28' } }, { at: { $lte: ' 2026-07-28\t' } }, { at: { $between: ['2026-07-01T00:00:00Z', '2026-07-28'] } },
    { $or: [{ stage: 'won' }, { $not: { at: { $lt: '2026-07-28' } } }] }, { at: { $gte: '{today}' } }, [['at', '>=', '2026-07-28']],
  ]) expect(filterNamesADay(names), JSON.stringify(names)).toBe(true);
  for (const names of [
    undefined, null, {}, { stage: 'won' }, { at: { $gte: '2026-07-28T00:00:00Z' } }, { at: { $gte: new Date() } }, { n: { $gt: 20260728 } }, { code: 'A-2026-07-28' },
  ]) expect(filterNamesADay(names), JSON.stringify(names)).toBe(false);
});

it('objectNamesADay: a default, a formula, a rule or a dated autonumber; not an instant, a plain number or a label', () => {
  const cel = (source: string) => ({ dialect: 'cel', source });
  const object = (field: object, rest: object = {}) => ({ name: 'o', fields: { f: { name: 'f', ...field } }, ...rest });
  for (const names of [
    object({ type: 'date', defaultValue: cel('today()') }),
    object({ type: 'formula', expression: cel('record.due < daysFromNow( 7 )') }),
    object({ type: 'text', readonlyWhen: cel('record.due < daysAgo(1)') }),
    object({ type: 'autonumber', autonumberFormat: 'D{YYYYMMDD}-{000}' }),
    object({ type: 'date' }, { validations: [{ name: 'v', type: 'script', condition: cel('record.f > today()') }] }),
  ]) expect(objectNamesADay(names), JSON.stringify(names)).toBe(true);
  for (const names of [
    undefined, object({ type: 'datetime', defaultValue: cel('now()') }), object({ type: 'autonumber', autonumberFormat: 'D-{0000}' }),
    object({ type: 'autonumber' }), object({ type: 'text', label: 'Due today' }), object({ type: 'text', defaultValue: cel('yesterday_today') }),
  ]) expect(objectNamesADay(names), JSON.stringify(names)).toBe(false);
});

describe('the engine completes a context without a zone', () => {
  const OBJECT = 'zone_probe';
  const DAY = { at: { $lte: '2026-07-28' } };
  const EAST_DAY = { at: { $lt: '2026-07-28T16:00:00.000Z' } };
  const UTC_DAY = { at: { $lt: '2026-07-29' } };

  let engine: ObjectQL;
  let wheres: unknown[];
  /** Every context the slot was asked to complete. */
  let asked: ExecutionContext[];
  /** The zone each middleware run was handed. */
  let zones: Array<string | undefined>;

  beforeEach(async () => {
    wheres = [];
    asked = [];
    zones = [];
    const record = async (_o: string, ast: { where?: unknown }) => { wheres.push(ast.where); };
    const driver = {
      name: 'recording', version: '0.0.0', supports: {},
      async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
      async find(o: string, ast: object) { await record(o, ast); return []; },
      async findOne(o: string, ast: object) { await record(o, ast); return null; },
      async count(o: string, ast: object) { await record(o, ast); return 0; },
      async create(_o: string, data: object) { return { ...data, id: 'r1' }; },
      async update(_o: string, id: string, data: object) { return { ...data, id }; },
      async updateMany(o: string, ast: object) { await record(o, ast); return 0; },
      async delete() { return true; },
      async deleteMany(o: string, ast: object) { await record(o, ast); return 0; },
      async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
      async commit() {}, async rollback() {},
    };
    engine = new ObjectQL();
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: OBJECT, label: 'Zone probe',
      fields: { id: { name: 'id', type: 'text' }, stage: { name: 'stage', type: 'text' }, at: { name: 'at', type: 'datetime' } },
    } as never, 'test');
    engine.registerMiddleware(async (opCtx, next) => { zones.push(opCtx.context?.timezone); await next(); });
    (engine as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT] = async (context: ExecutionContext) => {
      asked.push(context);
      return context.userId || context.isSystem ? { ...context, timezone: EAST } : context;
    };
  });

  const member = () => ctx({ userId: 'u', positions: [], permissions: [] });
  const system = () => ctx({ isSystem: true, positions: [], permissions: [] });

  it('every verb reads its own filter in the zone, as a person and as the system', async () => {
    for (const context of [member(), system()]) {
      const verbs: Record<string, () => Promise<unknown>> = {
        find: () => engine.find(OBJECT, { where: DAY, context } as EngineQueryOptions),
        findOne: () => engine.findOne(OBJECT, { where: DAY, context } as EngineQueryOptions),
        count: () => engine.count(OBJECT, { where: DAY, context }),
        update: () => engine.update(OBJECT, { stage: 'x' }, { where: DAY, multi: true, context } as never),
        delete: () => engine.delete(OBJECT, { where: DAY, multi: true, context } as never),
        padded: () => engine.find(OBJECT, { where: { at: { $lte: ' 2026-07-28 ' } }, context } as EngineQueryOptions),
      };
      for (const [verb, run] of Object.entries(verbs)) {
        wheres = [];
        await run();
        expect(wheres.at(-1), `${verb}, ${context.isSystem ? 'system' : 'member'}`).toEqual(EAST_DAY);
      }
      expect(context.timezone, 'the caller\'s context is not written to').toBeUndefined();
    }
  });

  it("`where` and `having` of an aggregate, before the chain", async () => {
    let ast: { where?: unknown; having?: unknown } = {};
    engine.registerMiddleware(async (opCtx, next) => { ast = structuredClone(opCtx.ast) as never; await next(); });
    await engine.aggregate(OBJECT, {
      where: DAY, groupBy: ['stage'], aggregations: [{ function: 'max', field: 'at', alias: 'last' }],
      having: { last: { $lte: '2026-07-28' } }, context: system(),
    } as unknown as EngineAggregateOptions);
    expect(ast.where).toEqual(EAST_DAY);
    expect(ast.having).toEqual({ last: EAST_DAY.at });
  });

  it("a person's operation reaches the middleware chain in the zone, whatever it filters by", async () => {
    await engine.find(OBJECT, { context: member() } as EngineQueryOptions);
    await engine.insert(OBJECT, { stage: 'x' }, { context: member() } as never);
    expect(zones).toEqual([EAST, EAST]);
  });

  it('a system operation whose filter names no day asks nothing and keeps its context', async () => {
    await engine.find(OBJECT, { where: { stage: 'won' }, context: system() } as EngineQueryOptions);
    expect(asked).toEqual([]);
    expect(zones).toEqual([undefined]);
  });

  it('a context that carries a zone keeps it; no context and an empty slot stay on UTC', async () => {
    await engine.find(OBJECT, { where: DAY, context: ctx({ ...member(), timezone: 'UTC' }) } as EngineQueryOptions);
    await engine.find(OBJECT, { where: DAY } as EngineQueryOptions);
    expect(asked).toEqual([]);
    expect(wheres).toEqual([UTC_DAY, UTC_DAY]);
    delete (engine as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT];
    await engine.find(OBJECT, { where: DAY, context: member() } as EngineQueryOptions);
    expect(wheres.at(-1)).toEqual(UTC_DAY);
  });

  it('inside an open transaction the zone is read on its connection', async () => {
    const ambient: unknown[] = [];
    const store = (engine as unknown as { txStore: { getStore(): { transaction?: unknown } | undefined } }).txStore;
    (engine as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT] = async (context: ExecutionContext) => {
      ambient.push(store.getStore()?.transaction);
      return { ...context, timezone: EAST };
    };
    const unit = (await engine.createContext(member()).beginTransaction())!;
    await unit.ctx.object(OBJECT).find({ where: DAY });
    await unit.ctx.commitTransaction(unit.handle);
    expect(ambient.length).toBeGreaterThan(0);
    expect(ambient.every((handle) => handle === unit.handle)).toBe(true);
    expect(wheres.at(-1)).toEqual(EAST_DAY);
  });
});

describe('[#46215] a save that opens a short transaction', () => {
  it('has asked for the zones before it opens, for the saver and for the system, and asks for none otherwise', async () => {
    const order: unknown[] = [];
    const engineOn = async (supports: Record<string, unknown>) => {
      const engine = new ObjectQL();
      const begin = async () => { order.push('begin'); return {}; };
      engine.registerDriver({
        name: 'short', version: '0.0.0', supports, async connect() {}, async disconnect() {},
        beginTransaction: begin, beginShortTransaction: begin, async commit() { order.push('commit'); }, async rollback() {},
      } as never, true);
      await engine.init();
      (engine as unknown as Record<symbol, unknown>)[CONTEXT_TIMEZONE_SLOT] = async (context: ExecutionContext) => {
        order.push({ isSystem: context.isSystem === true, tenantId: context.tenantId });
        return context;
      };
      return engine;
    };
    const saver = ctx({ userId: 'u', tenantId: 'org_east' });
    const zones = [{ isSystem: false, tenantId: 'org_east' }, { isSystem: true, tenantId: undefined }, { isSystem: true, tenantId: 'org_east' }];

    const short = await engineOn({ transactions: false, transactionsUnsupported: true, shortTransactions: true });
    await saveUnitOf(short)!(async () => { order.push('body'); }, saver);
    expect(order).toEqual([...zones, 'begin', 'body', 'commit']);
    order.length = 0;
    await short.createContext(saver).transaction(async () => { order.push('body'); });
    expect(order).toEqual([...zones, 'begin', 'body', 'commit']);

    order.length = 0;
    await saveUnitOf(await engineOn({ transactions: true }))!(async () => { order.push('body'); }, saver);
    expect(order).toEqual(['begin', 'body', 'commit']);
  });
});
