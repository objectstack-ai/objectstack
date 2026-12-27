// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write rules of department membership, on every write shape the engine
 * has: at most one primary department per person in an organization, nobody
 * placed in a unit that is switched off, no membership that ends before it
 * starts.
 *
 * Measured on a REAL engine (ObjectQL + SqlDriver over in-memory SQLite)
 * carrying the SHIPPED objects, bound through `bindPrimaryBuHooks`, the seam
 * the sharing plugin calls, so the hook dispatch, the batch scope, the
 * transaction and the projection onto `sys_user` are the real ones.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { markFlowWriteReferenceCheck } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { resolveThrownHttpError } from '@objectstack/types';
import { backfillPrimaryBu, bindPrimaryBuHooks } from './primary-bu-projection.js';

const SYS = { isSystem: true, userId: 'usr_admin' } as any;
const ORG = 'org_qa';
const OTHER_ORG = 'org_other';
const MEMBER = 'sys_business_unit_member';
const BU = 'sys_business_unit';

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** Users u1, u2; units east, south, west (on), closed (off) in ORG; far (on), far_closed (off) in OTHER_ORG. */
async function boot(opts: { rules?: boolean } = {}): Promise<ObjectQL> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  const engine = new ObjectQL();
  openEngines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysUser, SysBusinessUnit, SysBusinessUnitMember]) {
    engine.registry.registerObject(def as never, 'platform-objects', 'sys');
  }
  await engine.syncSchemas();
  if (opts.rules !== false) bindPrimaryBuHooks(engine as never);
  for (const id of [ORG, OTHER_ORG]) await engine.insert('sys_organization', { id, name: id, slug: id }, { context: SYS });
  for (const id of ['u1', 'u2']) await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYS });
  for (const [id, org, active] of [
    ['east', ORG, true], ['south', ORG, true], ['west', ORG, true], ['closed', ORG, false], ['far', OTHER_ORG, true],
    ['far_closed', OTHER_ORG, false],
  ] as const) {
    await engine.insert(BU, { id, name: `Unit ${id}`, kind: 'department', active, organization_id: org }, { context: SYS });
  }
  return engine;
}

const row = (id: string, unit: string, extra: Record<string, unknown> = {}) =>
  ({ id, user_id: 'u1', business_unit_id: unit, organization_id: unit.startsWith('far') ? OTHER_ORG : ORG, ...extra });
const add = (engine: ObjectQL, id: string, unit: string, extra: Record<string, unknown> = {}) =>
  engine.insert(MEMBER, row(id, unit, extra), { context: SYS });
const patch = (engine: ObjectQL, id: string, data: Record<string, unknown>) =>
  engine.update(MEMBER, { id, ...data }, { context: SYS } as any);

/** `{ membership id: is it primary }`, as stored. */
async function flags(engine: ObjectQL): Promise<Record<string, boolean>> {
  const rows = (await engine.find(MEMBER, { where: {}, context: SYS })) as Array<Record<string, any>>;
  return Object.fromEntries(rows.map((r) => [r.id, r.is_primary === true]).sort());
}
async function projected(engine: ObjectQL, id = 'u1'): Promise<unknown> {
  return ((await engine.findOne('sys_user', { where: { id }, context: SYS })) as any)?.primary_business_unit_id ?? null;
}

/** The refusal's envelope, as every HTTP door derives it. */
function expectRefusal(err: any, field: string): void {
  expect(err).toBeInstanceOf(Error);
  expect(err.code).toBe('VALIDATION_FAILED');
  expect(resolveThrownHttpError(err).status).toBe(400);
  expect(err.fields).toEqual([expect.objectContaining({ field, code: 'invalid_value' })]);
}

describe('a person has at most one primary department (real engine, shipped objects)', () => {
  it('left unset: the first department is the primary one, the later ones are not', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south');
    await add(engine, 'm3', 'west', { is_primary: null });
    expect(await flags(engine)).toEqual({ m1: true, m2: false, m3: false });
    expect(await projected(engine)).toBe('east');
  });

  it('CONTROL: without the rules an unset flag stores no answer for the first department', async () => {
    const engine = await boot({ rules: false });
    await add(engine, 'm1', 'east');
    expect(await flags(engine)).toEqual({ m1: false });
  });

  it('created as primary: the flag moves from the old department, and the projection follows', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south', { is_primary: true });
    expect(await flags(engine)).toEqual({ m1: false, m2: true });
    expect(await projected(engine)).toBe('south');
  });

  it('switched on by id: the flag moves, and moves back', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south');
    await patch(engine, 'm2', { is_primary: true });
    expect(await flags(engine)).toEqual({ m1: false, m2: true });
    await patch(engine, 'm1', { is_primary: true });
    expect(await flags(engine)).toEqual({ m1: true, m2: false });
    expect(await projected(engine)).toBe('east');
  });

  it('another person, and the same person in another organization, keep their own', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south', { user_id: 'u2', is_primary: true });
    await add(engine, 'm3', 'far');
    await add(engine, 'm4', 'west', { is_primary: true });
    expect(await flags(engine)).toEqual({ m1: false, m2: true, m3: true, m4: true });
  });

  it('sent as false, as a create form sends an untouched checkbox: the same as left unset', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east', { is_primary: false });
    await add(engine, 'm2', 'south', { is_primary: false });
    expect(await flags(engine)).toEqual({ m1: true, m2: false });
    expect(await projected(engine)).toBe('east');
  });

  it('taking the flag off, or deleting the primary one, chooses no other', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm0', 'west');
    await patch(engine, 'm1', { is_primary: false });
    expect(await flags(engine)).toEqual({ m0: false, m1: false });
    await patch(engine, 'm1', { is_primary: true });
    await engine.delete(MEMBER, { where: { id: 'm1' }, context: SYS } as any);
    expect(await flags(engine)).toEqual({ m0: false });
    expect(await projected(engine)).toBeNull();
  });

  it('a primary membership handed to another person becomes the primary one of that person', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south', { user_id: 'u2' });
    await patch(engine, 'm1', { user_id: 'u2' });
    expect(await flags(engine)).toEqual({ m1: true, m2: false });
    expect(await projected(engine, 'u2')).toBe('east');
    expect(await projected(engine, 'u1')).toBeNull();
  });

  it('batch insert: one named row wins over the unset ones, whatever the order', async () => {
    const engine = await boot();
    await engine.insert(MEMBER, [row('m1', 'east'), row('m2', 'south', { is_primary: true }), row('m3', 'west')], { context: SYS });
    expect(await flags(engine)).toEqual({ m1: false, m2: true, m3: false });
    expect(await projected(engine)).toBe('south');
  });

  it('batch insert naming two primary departments of one person is refused whole', async () => {
    const engine = await boot();
    const err = await engine
      .insert(MEMBER, [row('m1', 'east', { is_primary: true }), row('m2', 'south', { is_primary: true })], { context: SYS })
      .catch((e) => e);
    expectRefusal(err, 'is_primary');
    expect(await flags(engine)).toEqual({});
  });

  it('a predicate update that would switch two on for one person is refused whole', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south');
    const all = (data: Record<string, unknown>, where: Record<string, unknown>) =>
      engine.update(MEMBER, data, { where, multi: true, context: SYS } as any);
    expectRefusal(await all({ is_primary: true }, { user_id: 'u1' }).catch((e) => e), 'is_primary');
    expect(await flags(engine)).toEqual({ m1: true, m2: false });
    // One matched membership per person is an ordinary move.
    await all({ is_primary: true }, { business_unit_id: 'south' });
    expect(await flags(engine)).toEqual({ m1: false, m2: true });
  });

  it('the move and the write are one: a move that fails leaves both as they were', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input.id === 'm1') throw new Error('history is down');
    }, { object: MEMBER });
    await expect(add(engine, 'm2', 'south', { is_primary: true })).rejects.toThrow('history is down');
    expect(await flags(engine)).toEqual({ m1: true });
    expect(await projected(engine)).toBe('east');
  });

  it("runs inside a caller's transaction, and rolls back with it", async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await expect(engine.transaction(async (trx: any) => {
      await engine.insert(MEMBER, row('m2', 'south', { is_primary: true }), { context: { ...SYS, ...trx } });
      throw new Error('caller changed its mind');
    })).rejects.toThrow('caller changed its mind');
    expect(await flags(engine)).toEqual({ m1: true });
  });

  it('rows stored before the rules: the projection takes the lowest id at boot and says how many people it concerns; one save settles them', async () => {
    const engine = await boot({ rules: false });
    for (const [id, unit] of [['m1', 'south'], ['m2', 'east'], ['m3', 'west']]) await add(engine, id, unit, { is_primary: true });
    await add(engine, 'n1', 'east', { user_id: 'u2', is_primary: true });
    bindPrimaryBuHooks(engine as never);
    const logger = { info: vi.fn(), warn: vi.fn() };
    expect(await backfillPrimaryBu(engine as never, logger)).toEqual({ updated: 2, refused: 0 });
    expect(await projected(engine)).toBe('south');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][1]).toEqual({ users: 1, sample: ['u1'] });
    expect(await flags(engine)).toEqual({ m1: true, m2: true, m3: true, n1: true });

    // The write-time projection picks the same row as the boot one.
    await patch(engine, 'm3', { function_in_business_unit: 'lead' });
    expect(await projected(engine)).toBe('south');
    // A form re-sends the flag it shows: that names this one.
    await patch(engine, 'm3', { is_primary: true });
    expect(await flags(engine)).toEqual({ m1: false, m2: false, m3: true, n1: true });
    expect(await projected(engine)).toBe('west');
  });

  it('a primary membership in two organizations is no duplicate, and is not reported', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'far');
    const logger = { info: vi.fn(), warn: vi.fn() };
    await backfillPrimaryBu(engine as never, logger);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('a primary membership that has ended (real engine, shipped objects)', () => {
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const ENDED = { effective_from: at(-30), effective_to: at(-1) };
  const FUTURE = { effective_from: at(1) };
  /** u1 held east as the primary unit, and the membership has ended. */
  async function moved(): Promise<ObjectQL> {
    const engine = await boot();
    await add(engine, 'm1', 'east', { is_primary: true, ...ENDED });
    expect(await flags(engine)).toEqual({ m1: true });
    expect(await projected(engine)).toBeNull();
    return engine;
  }

  it.each([['left unset', {}], ['sent as false', { is_primary: false }]])(
    'gives the flag up to a new membership whose flag is %s',
    async (_name, flag) => {
      const engine = await moved();
      const created: any = await add(engine, 'm2', 'south', flag);
      expect(created.is_primary).toBe(true);
      expect(await flags(engine)).toEqual({ m1: false, m2: true });
      expect(await projected(engine)).toBe('south');
      // The flag is held again: the next one does not take it.
      await add(engine, 'm3', 'west', flag);
      expect(await flags(engine)).toEqual({ m1: false, m2: true, m3: false });
    },
  );

  it('one that ends at this moment has ended, and one that ends a moment later has not', async () => {
    const now = Date.now();
    vi.useFakeTimers({ now, toFake: ['Date'] });
    try {
      for (const [end, flagsAfter] of [[now, { m1: false, m2: true }], [now + 1, { m1: true, m2: false }]] as const) {
        const engine = await boot();
        await add(engine, 'm1', 'east', { effective_to: new Date(end).toISOString() });
        await add(engine, 'm2', 'south');
        expect(await flags(engine)).toEqual(flagsAfter);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([['the last century', '1995-04-01', '2000-03-31'], ['before 1970', '1962-04-01', '1969-03-31']])(
    '[#44073] an end in %s has ended, stored or sent',
    async (_name, effective_from, effective_to) => {
      const HISTORY = { effective_from, effective_to };
      // The history of a person in order: the old membership, then the current one.
      const engine = await boot();
      await add(engine, 'm1', 'east', { is_primary: true, ...HISTORY });
      await add(engine, 'm2', 'south');
      expect(await flags(engine)).toEqual({ m1: false, m2: true });
      expect(await projected(engine)).toBe('south');
      // Added after a membership that has ended too, it takes the flag from none.
      const past = await moved();
      await add(past, 'm2', 'south', HISTORY);
      expect(await flags(past)).toEqual({ m1: true, m2: false });
    },
  );

  it('[#44073] an end written without a zone is read as it is stored, in UTC, wherever the server runs', async () => {
    vi.stubEnv('TZ', 'Asia/Shanghai');
    // The process follows it: a bare wall clock is eight hours behind UTC's reading of it.
    expect(new Date('2026-06-01T08:00:00').toISOString()).toBe('2026-06-01T00:00:00.000Z');
    const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString().slice(0, 19);
    const engine = await moved();
    // One hour ahead in UTC, seven hours ago on the server's own clock face.
    await add(engine, 'm2', 'south', { effective_to: inHours(1) });
    expect(await flags(engine)).toEqual({ m1: false, m2: true });
    const past = await moved();
    await add(past, 'm2', 'south', { effective_to: inHours(-1) });
    expect(await flags(past)).toEqual({ m1: true, m2: false });
  });

  it('one that has not begun keeps the flag, and so does an ended one from a membership that has ended itself', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east', FUTURE);
    await add(engine, 'm2', 'south');
    await add(engine, 'm3', 'west', { is_primary: false });
    expect(await flags(engine)).toEqual({ m1: true, m2: false, m3: false });

    const past = await moved();
    await add(past, 'm2', 'south', ENDED);
    expect(await flags(past)).toEqual({ m1: true, m2: false });
    // One that has not begun is not ended: it takes the flag.
    await add(past, 'm3', 'west', FUTURE);
    expect(await flags(past)).toEqual({ m1: false, m2: false, m3: true });
  });

  it('an ended membership stored for a person with a current primary one takes nothing; for a person with none it is the primary one', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south', ENDED);
    await add(engine, 'm3', 'west', { is_primary: false, ...ENDED });
    await add(engine, 'n1', 'west', { user_id: 'u2', ...ENDED });
    expect(await flags(engine)).toEqual({ m1: true, m2: false, m3: false, n1: true });
    expect(await projected(engine)).toBe('east');
  });

  it('of another organization, or of another person, keeps its flag', async () => {
    const engine = await moved();
    await add(engine, 'm2', 'far', ENDED);
    await add(engine, 'n1', 'east', { user_id: 'u2', ...ENDED });
    await add(engine, 'm3', 'south');
    expect(await flags(engine)).toEqual({ m1: false, m2: true, m3: true, n1: true });
    expect(await projected(engine)).toBe('south');
  });

  it('the new membership and the move are one: a move that fails leaves both as they were', async () => {
    const engine = await moved();
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input.id === 'm1') throw new Error('history is down');
    }, { object: MEMBER });
    await expect(add(engine, 'm2', 'south')).rejects.toThrow('history is down');
    expect(await flags(engine)).toEqual({ m1: true });
    expect(await projected(engine)).toBeNull();
  });

  it('a batch ends with one primary membership per person, whatever the order', async () => {
    const batch = (engine: ObjectQL, rows: unknown[]) => engine.insert(MEMBER, rows as any, { context: SYS });
    // One is stored: the first row that has not ended takes its flag.
    const engine = await moved();
    await engine.insert(BU, { id: 'north', name: 'Unit north', kind: 'department', active: true, organization_id: ORG }, { context: SYS });
    await batch(engine, [row('m2', 'south', ENDED), row('m3', 'west'), row('m4', 'north')]);
    expect(await flags(engine)).toEqual({ m1: false, m2: false, m3: true, m4: false });
    expect(await projected(engine)).toBe('west');
    // None is stored: an ended row and a current one, in both orders.
    for (const rows of [[row('m1', 'east', ENDED), row('m2', 'south')], [row('m2', 'south'), row('m1', 'east', ENDED)]]) {
      const fresh = await boot();
      await batch(fresh, [...rows, row('n1', 'east', { user_id: 'u2' })]);
      expect(await flags(fresh)).toEqual({ m1: false, m2: true, n1: true });
      expect(await projected(fresh)).toBe('south');
    }
    // A row that is named primary keeps the flag, ended or not.
    const named = await boot();
    await batch(named, [row('m1', 'east', { is_primary: true, ...ENDED }), row('m2', 'south')]);
    expect(await flags(named)).toEqual({ m1: true, m2: false });
  });

  it('an update takes the flag from no membership that it does not name', async () => {
    const engine = await moved();
    await add(engine, 'm2', 'south', { user_id: 'u2' });
    await patch(engine, 'm2', { is_primary: false });
    await patch(engine, 'm2', { user_id: 'u1' });
    await patch(engine, 'm2', { function_in_business_unit: 'lead' });
    expect(await flags(engine)).toEqual({ m1: true, m2: false });
  });
});

describe('an app hook that shapes the answer of the write changes no rule', () => {
  /** Runs before the rules' own after-write handlers and the projection's. */
  const shape = (engine: ObjectQL, event: string, change: (ctx: any) => void) =>
    engine.registerHook(event, async (ctx: any) => change(ctx), { object: MEMBER, priority: 1 });

  it('a create answered with its id alone still moves the flag', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    shape(engine, 'afterInsert', (ctx) => { ctx.result = { id: ctx.result.id }; });
    expect(await add(engine, 'm2', 'south', { is_primary: true })).toEqual({ id: 'm2' });
    expect(await flags(engine)).toEqual({ m1: false, m2: true });
    expect(await projected(engine)).toBe('south');
  });

  it('an update whose answer, pre-image and payload were changed still moves the flag, and both people are projected', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'south');
    await add(engine, 'n1', 'west', { user_id: 'u2' });
    shape(engine, 'afterUpdate', (ctx) => {
      ctx.result = { id: 'm2' };
      ctx.previous = {};
      ctx.input.data = {};
    });
    await patch(engine, 'm2', { is_primary: true });
    expect(await flags(engine)).toEqual({ m1: false, m2: true, n1: true });
    expect(await projected(engine)).toBe('south');
    // Handed over: it is the primary one of its new person, and the old one has none.
    await patch(engine, 'm2', { user_id: 'u2' });
    expect(await flags(engine)).toEqual({ m1: false, m2: true, n1: false });
    expect([await projected(engine, 'u1'), await projected(engine, 'u2')]).toEqual([null, 'south']);
  });
});

describe('nobody is placed in a unit that is switched off', () => {
  it('a new membership, and a membership moved there, are refused', async () => {
    const engine = await boot();
    expectRefusal(await add(engine, 'm1', 'closed').catch((e) => e), 'business_unit_id');
    await add(engine, 'm1', 'east');
    expectRefusal(await patch(engine, 'm1', { business_unit_id: 'closed' }).catch((e) => e), 'business_unit_id');
    expect(((await engine.findOne(MEMBER, { where: { id: 'm1' }, context: SYS })) as any).business_unit_id).toBe('east');
  });

  it('a membership the unit had when it was switched off can still be edited, moved out and deleted', async () => {
    const engine = await boot();
    await add(engine, 'm1', 'east');
    await add(engine, 'm2', 'east', { user_id: 'u2' });
    await engine.update(BU, { id: 'east', active: false }, { context: SYS } as any);
    await patch(engine, 'm1', { business_unit_id: 'east', function_in_business_unit: 'lead' });
    await patch(engine, 'm1', { business_unit_id: 'south' });
    await engine.delete(MEMBER, { where: { id: 'm2' }, context: SYS } as any);
    expect(await flags(engine)).toEqual({ m1: true });
  });
});

describe('the unit is judged on what the writer reads', () => {
  /** An administrator of ORG, and a clerk whose reads of units a middleware decides. */
  const ADMIN = { userId: 'u2', tenantId: ORG, positions: [], permissions: [] } as any;
  const CLERK = { ...ADMIN, userId: 'u1' } as any;
  const UNKNOWN = 'no_such_unit';

  /** Everything a refused writer is answered, with the id they sent spelled out of it. */
  async function answer(write: Promise<unknown>, sent: string): Promise<Record<string, unknown>> {
    const err: any = await write.then(() => { throw new Error(`the write naming '${sent}' landed`); }, (e) => e);
    const { status, code } = resolveThrownHttpError(err);
    return JSON.parse(JSON.stringify({ status, code, name: err.name, message: err.message, fields: err.fields }).replaceAll(sent, 'SENT'));
  }
  const own = (id: string, unit: string, extra: Record<string, unknown> = {}) => ({ id, user_id: 'u1', business_unit_id: unit, ...extra });
  const units = (engine: ObjectQL, decide: (opCtx: any, next: () => Promise<void>) => Promise<void>) =>
    engine.registerMiddleware(
      (opCtx: any, next: () => Promise<void>) => (opCtx.context?.userId === CLERK.userId && !opCtx.context.isSystem ? decide(opCtx, next) : next()),
      { object: BU },
    );
  const noRead = async () => { throw Object.assign(new Error('no read'), { code: 'PERMISSION_DENIED', status: 403 }); };

  it("a unit outside the writer's reach answers as an unknown one, on every write that names it", async () => {
    vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
    const engine = await boot();
    await engine.insert(MEMBER, own('m1', 'east'), { context: ADMIN });
    const writes: Record<string, (unit: string) => Promise<unknown>> = {
      create: (unit) => engine.insert(MEMBER, own('m2', unit), { context: ADMIN }),
      'create as primary': (unit) => engine.insert(MEMBER, own('m2', unit, { is_primary: true }), { context: ADMIN }),
      'batch create': (unit) => engine.insert(MEMBER, [own('m2', 'south'), own('m3', unit)], { context: ADMIN }),
      move: (unit) => engine.update(MEMBER, { id: 'm1', business_unit_id: unit }, { context: ADMIN } as any),
      'move and hand over': (unit) => engine.update(MEMBER, { id: 'm1', business_unit_id: unit, user_id: 'u2' }, { context: ADMIN } as any),
      'filtered move': (unit) =>
        engine.update(MEMBER, { business_unit_id: unit }, { where: { user_id: 'u1' }, multi: true, context: ADMIN } as any),
    };
    // The engine's own answer, from an engine that carries no rules.
    const bare = await boot({ rules: false });
    const expected = await answer(bare.insert(MEMBER, own('m2', UNKNOWN), { context: ADMIN }), UNKNOWN);
    expect(expected).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', fields: [{ field: 'business_unit_id', code: 'reference_not_found' }] });
    for (const [name, write] of Object.entries(writes)) {
      for (const unit of ['far_closed', 'far', UNKNOWN]) expect(await answer(write(unit), unit), `${name}: ${unit}`).toEqual(expected);
    }
    expect(await flags(engine)).toEqual({ m1: true });
  });

  it('a switched-off unit in reach keeps its clear refusal', async () => {
    const engine = await boot();
    const err = await engine.insert(MEMBER, own('m1', 'closed'), { context: ADMIN }).catch((e) => e);
    expectRefusal(err, 'business_unit_id');
    expect(err.message).toContain("Business unit 'Unit closed' is switched off");
  });

  /** A system write that runs for ORG: a plain one, and a flow's. */
  const BOUND = { isSystem: true, tenantId: ORG } as any;
  const FLOW = markFlowWriteReferenceCheck({ ...BOUND, userId: 'u1', actor: 'svc:flow:join' }) as any;
  const expectSwitchedOff = (err: any, unit: string) => {
    expectRefusal(err, 'business_unit_id');
    expect(err.message).toContain(`Business unit 'Unit ${unit}' is switched off`);
  };

  it('a system write is judged on the units its context reads: every unit, or those of the organization it runs for', async () => {
    vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
    const engine = await boot();
    for (const unit of ['closed', 'far_closed']) expectSwitchedOff(await add(engine, 'm1', unit).catch((e) => e), unit);
    for (const context of [BOUND, FLOW]) {
      expectSwitchedOff(await engine.insert(MEMBER, own('m1', 'closed'), { context }).catch((e) => e), 'closed');
    }
    expect(await flags(engine)).toEqual({});
  });

  it('a change of unit into a switched-off one is refused by name, for a person and for a system write', async () => {
    vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
    const engine = await boot();
    await add(engine, 'm1', 'east');
    for (const context of [ADMIN, SYS, BOUND, FLOW]) {
      const move = engine.update(MEMBER, { id: 'm1', business_unit_id: 'closed' }, { context } as any);
      expectSwitchedOff(await move.catch((e) => e), 'closed');
    }
    expect(((await engine.findOne(MEMBER, { where: { id: 'm1' }, context: SYS })) as any).business_unit_id).toBe('east');
  });

  it("a flow's write naming a unit outside the organization it runs for gets the reference check's one answer", async () => {
    vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
    const engine = await boot();
    await add(engine, 'm1', 'east');
    // Memberships of outside units, stored by a system write.
    const held: Record<string, string> = { far_closed: 'h1', far: 'h2', [UNKNOWN]: 'h3' };
    for (const [unit, id] of Object.entries(held)) await engine.insert(MEMBER, own(id, unit), { context: BOUND });
    const before = await flags(engine);
    const update = (data: Record<string, unknown>) => engine.update(MEMBER, data as any, { context: FLOW } as any);
    const named: Record<string, (unit: string) => Promise<unknown>> = {
      create: (unit) => engine.insert(MEMBER, own('m2', unit), { context: FLOW }),
      'change of unit': (unit) => update({ id: 'm1', business_unit_id: unit }),
      'hand-over that names the unit': (unit) => update({ id: held[unit], business_unit_id: unit, user_id: 'u2' }),
    };
    const expected = await answer(named.create(UNKNOWN), UNKNOWN);
    expect(expected).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', fields: [{ field: 'business_unit_id', code: 'reference_not_found' }] });
    for (const [name, write] of Object.entries(named)) {
      for (const unit of Object.keys(held)) expect(await answer(write(unit), unit), `${name}: ${unit}`).toEqual(expected);
    }
    const hand = (unit: string) => answer(update({ id: held[unit], user_id: 'u2' }), unit);
    const unnamed = await hand(UNKNOWN);
    expect(unnamed).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', fields: [{ field: 'business_unit_id', code: 'reference_not_found' }] });
    for (const unit of Object.keys(held)) expect(await hand(unit), `hand-over: ${unit}`).toEqual(unnamed);
    expect(await flags(engine)).toEqual(before);
  });

  it('stated limit: a plain system write that runs for one organization passes the rule for any other unit, and a hand-over of it is refused', async () => {
    vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
    const engine = await boot();
    await add(engine, 'm0', 'east', { user_id: 'u2' });
    for (const [id, unit] of [['h1', 'far_closed'], ['h2', 'far'], ['h3', UNKNOWN]]) {
      await engine.update(MEMBER, { id: 'm0', business_unit_id: unit }, { context: BOUND } as any);
      await engine.insert(MEMBER, own(id, unit), { context: BOUND });
      const hand = engine.update(MEMBER, { id, user_id: 'u2' }, { context: BOUND } as any);
      expect(await answer(hand, unit)).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', fields: [{ field: 'business_unit_id', code: 'reference_not_found' }] });
    }
    // The three are compared inside the organization the context names: the first is the primary one.
    expect(await flags(engine)).toEqual({ h1: true, h2: false, h3: false, m0: true });
  });

  it('a writer who reads no units places nobody: naming one, or handing a membership over, answers the same for each', async () => {
    const engine = await boot();
    await add(engine, 'on', 'east');
    await add(engine, 'off', 'south');
    await engine.update(BU, { id: 'south', active: false }, { context: SYS } as any);
    units(engine, noRead);
    const create = (unit: string) => answer(engine.insert(MEMBER, own('m1', unit), { context: CLERK }), unit);
    expect(await create('closed')).toEqual(await create(UNKNOWN));
    expect(await create('east')).toEqual(await create(UNKNOWN));

    const hand = (id: string, data: Record<string, unknown>, sent: string) =>
      answer(engine.update(MEMBER, { id, user_id: 'u2', ...data }, { context: CLERK } as any), sent);
    expect(await hand('off', { business_unit_id: 'south' }, 'south')).toEqual(await create(UNKNOWN));
    expect(await hand('on', { business_unit_id: 'east' }, 'east')).toEqual(await create(UNKNOWN));
    const unnamed = await hand('off', {}, 'south');
    expect(unnamed).toMatchObject({ status: 400, fields: [{ field: 'business_unit_id', code: 'reference_not_found' }] });
    expect(await hand('on', {}, 'east')).toEqual(unnamed);

    // Every other edit of a membership stays theirs.
    await engine.update(MEMBER, { id: 'off', function_in_business_unit: 'lead' }, { context: CLERK } as any);
    const rows = (await engine.find(MEMBER, { where: {}, context: SYS })) as any[];
    expect(rows.map((r) => [r.id, r.user_id]).sort()).toEqual([['off', 'u1'], ['on', 'u1']]);
  });

  it('a unit served without its switch: the stored one decides, and the refusal says no more than was served', async () => {
    const engine = await boot();
    units(engine, async (opCtx, next) => {
      await next();
      for (const r of [opCtx.result].flat()) if (r) { delete r.active; delete r.name; }
    });
    await engine.insert(MEMBER, own('m1', 'east'), { context: CLERK });
    const err = await engine.insert(MEMBER, own('m2', 'closed'), { context: CLERK }).catch((e) => e);
    expectRefusal(err, 'business_unit_id');
    expect(err.message).not.toMatch(/closed|switched|active/);
    expect(await flags(engine)).toEqual({ m1: true });
  });

  it('a read of the unit that fails refuses the write', async () => {
    const engine = await boot();
    let failed = false;
    units(engine, async (_opCtx, next) => {
      if (failed) return next();
      failed = true;
      throw new Error('the connection dropped');
    });
    await expect(engine.insert(MEMBER, own('m1', 'closed'), { context: CLERK })).rejects.toThrow('the connection dropped');
    expect(await flags(engine)).toEqual({});
  });
});

describe('a membership does not end before it starts', () => {
  const FROM = '2026-06-01T00:00:00.000Z';
  const BEFORE = '2026-05-01T00:00:00.000Z';
  const AFTER = '2026-07-01T00:00:00.000Z';

  it('is refused on create and on edit, judged with the stored end of the pair', async () => {
    const engine = await boot();
    expectRefusal(await add(engine, 'm1', 'east', { effective_from: FROM, effective_to: BEFORE }).catch((e) => e), 'effective_to');
    await add(engine, 'm1', 'east', { effective_from: FROM });
    expectRefusal(await patch(engine, 'm1', { effective_to: BEFORE }).catch((e) => e), 'effective_to');
    await patch(engine, 'm1', { effective_to: AFTER });
    await patch(engine, 'm1', { effective_from: null });
    await patch(engine, 'm1', { effective_to: BEFORE });
  });

  it('[#44073] an end without a zone and a start with one are compared as they are stored, wherever the server runs', async () => {
    vi.stubEnv('TZ', 'Asia/Shanghai');
    const engine = await boot();
    // 00:00 UTC to 01:00 UTC; the end read in the server's zone would come seven hours before the start.
    await add(engine, 'm1', 'east', { effective_from: FROM, effective_to: '2026-06-01T01:00:00' });
    expectRefusal(await patch(engine, 'm1', { effective_to: '2026-05-31T23:00:00' }).catch((e) => e), 'effective_to');
  });

  it('a pair stored before the rule does not block other edits, re-sent as stored', async () => {
    const engine = await boot({ rules: false });
    await add(engine, 'm1', 'east', { effective_from: FROM, effective_to: BEFORE });
    bindPrimaryBuHooks(engine as never);
    await patch(engine, 'm1', { effective_from: FROM, effective_to: BEFORE, function_in_business_unit: 'deputy' });
    expect(((await engine.findOne(MEMBER, { where: { id: 'm1' }, context: SYS })) as any).function_in_business_unit).toBe('deputy');
  });
});
