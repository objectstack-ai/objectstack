// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The engine → driver hop is a closed contract: a data driver is handed the
 * keys `DriverOptionsSchema` declares and nothing else (the precedent is the
 * closed engine option bags of #4400, one hop further down).
 *
 * The seam under test is the options argument as a driver RECEIVES it, read
 * off a recording driver double — the shape `engine-driver-read-scope.test.ts`
 * uses, since `@objectstack/objectql` cannot import a driver. Each verb is
 * driven with a caller bag that carries its own engine-level keys (`where`,
 * `fields`, `limit`, `multi`, a write-observability callback), because a
 * caller's bag is what the engine builds a driver's options from.
 *
 * Both directions are pinned: nothing undeclared arrives (the rule), and every
 * declared key the engine threads still arrives with its value (the control),
 * so the rule cannot be met by handing the driver nothing. A third block pins
 * that the `after*` hook view of `input.options` stays ADDITIVE (HookContext
 * PHASE contract) — the cut is the driver's, never the hooks'.
 */

import { describe, it, expect } from 'vitest';
import { DriverOptionsSchema, RLS_DENY_FILTER } from '@objectstack/spec/data';
import type { EngineQueryOptions, EngineUpdateOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ObjectQL } from './engine.js';
import {
  declaredDriverOptionKeys,
  mergeDriverOptionsIntoHookView,
  pickDeclaredDriverOptions,
} from './engine-driver-options.js';

const ORG = 'org_a';
const TZ = 'Asia/Shanghai';
const TRX = { handle: 'trx_1' };

/** The caller every verb runs as: an organization, a timezone and an open unit. */
const CALLER: ExecutionContext = {
  userId: 'usr_1',
  tenantId: ORG,
  timezone: TZ,
  transaction: TRX,
} as ExecutionContext;

interface ReceivedCall {
  method: string;
  /** Every own key of the options object exactly as the driver received it. */
  keys: Array<string | symbol>;
  options: Record<string, unknown> | undefined;
}

/**
 * A driver double that records the options argument of every data method it
 * is handed, and otherwise serves one in-memory table.
 */
function makeRecordingDriver(received: ReceivedCall[]) {
  const rows = new Map<string, Record<string, unknown>>();
  let nextId = 0;
  const record = (method: string, options: unknown) => {
    const opts = options && typeof options === 'object' ? (options as Record<string, unknown>) : undefined;
    received.push({ method, keys: opts ? Reflect.ownKeys(opts) : [], options: opts ? { ...opts } : undefined });
  };
  const matching = (where: any) =>
    [...rows.values()].filter((r) => !where || Object.entries(where).every(([k, v]) => k.startsWith('$') || r[k] === v));
  const driver: any = {
    name: 'memory',
    version: '0.0.0',
    supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async syncSchema() {},
    async execute(_command: unknown, _params: unknown, options: unknown) { record('execute', options); return []; },
    async find(_o: string, ast: any, options: unknown) {
      record('find', options);
      const hit = matching(ast?.where);
      return typeof ast?.limit === 'number' ? hit.slice(0, ast.limit) : hit;
    },
    async findOne(_o: string, ast: any, options: unknown) { record('findOne', options); return matching(ast?.where)[0] ?? null; },
    async count(_o: string, ast: any, options: unknown) { record('count', options); return matching(ast?.where).length; },
    async create(_o: string, data: any, options: unknown) {
      record('create', options);
      nextId += 1;
      const row = { ...data, id: data.id ?? `r_${nextId}` };
      rows.set(row.id, row);
      return row;
    },
    async bulkCreate(_o: string, data: any[], options: unknown) {
      record('bulkCreate', options);
      return data.map((d) => { nextId += 1; const row = { ...d, id: d.id ?? `r_${nextId}` }; rows.set(row.id, row); return row; });
    },
    async update(_o: string, id: string, data: any, options: unknown) {
      record('update', options);
      const cur = rows.get(id);
      if (!cur) return null;
      const next = { ...cur, ...data, id };
      rows.set(id, next);
      return next;
    },
    async updateMany(_o: string, ast: any, data: any, options: unknown) {
      record('updateMany', options);
      const hit = matching(ast?.where);
      for (const r of hit) rows.set(r.id as string, { ...r, ...data, id: r.id });
      return hit.length;
    },
    async delete(_o: string, id: string, options: unknown) { record('delete', options); return rows.delete(id); },
    async deleteMany(_o: string, ast: any, options: unknown) {
      record('deleteMany', options);
      const hit = matching(ast?.where);
      for (const r of hit) rows.delete(r.id as string);
      return hit.length;
    },
    async bulkUpdate() { return []; }, async bulkDelete() {},
  };
  return driver;
}

/** Tenant-scoped by default: the registry injects `organization_id`. */
const TASK = { name: 'dopt_task', fields: { title: { type: 'text' }, status: { type: 'text' } } } as any;

async function makeEngine() {
  const received: ReceivedCall[] = [];
  const engine = new ObjectQL();
  engine.registerDriver(makeRecordingDriver(received), true);
  await engine.init();
  engine.registry.registerObject(TASK, 'com.example.driver-options');
  engine.setTenancyPostureProvider(() => 'isolated');
  return { engine, received };
}

/** Drive every verb the rule names, each with its caller bag's own keys. */
async function driveEveryVerb(engine: ObjectQL): Promise<void> {
  const [a] = (await engine.insert('dopt_task', [{ title: 'a', status: 'todo' }, { title: 'b', status: 'todo' }], {
    context: CALLER,
    onFieldsDropped: () => {},
  } as any)) as Array<Record<string, unknown>>;
  await engine.find('dopt_task', { where: { status: 'todo' }, fields: ['title'], limit: 5, offset: 0, context: CALLER });
  await engine.findOne('dopt_task', { where: { id: a!.id }, context: CALLER });
  await engine.count('dopt_task', { where: { status: 'todo' } }, { context: CALLER });
  await engine.update('dopt_task', { id: a!.id, title: 'a2' }, { context: CALLER, onFieldsDropped: () => {} } as any);
  await engine.update('dopt_task', { status: 'done' }, { where: { status: 'todo' }, multi: true, context: CALLER } as any);
  await engine.delete('dopt_task', { where: { id: a!.id }, context: CALLER } as any);
  await engine.delete('dopt_task', { where: { status: 'done' }, multi: true, context: CALLER } as any);
}

describe('a data driver receives the declared driver options and nothing else', () => {
  it('the hop key set is DriverOptionsSchema\'s declared keys; the only shape keys it leaves out admit no value', () => {
    const shape = DriverOptionsSchema.shape as Record<string, { safeParse(v: unknown): { success: boolean } }>;
    const declared = declaredDriverOptionKeys();
    for (const key of declared) expect(Object.keys(shape)).toContain(key);
    for (const key of ['transaction', 'tenantId', 'tenantIds', 'timezone', 'preserveAudit', 'bypassTenantAudit']) {
      expect(declared.has(key), key).toBe(true);
    }
    // What is left out is a retired tombstone: it refuses every value.
    const left = Object.keys(shape).filter((k) => !declared.has(k));
    expect(left.length).toBeGreaterThan(0);
    for (const key of left) {
      for (const probe of [1, 'x', true, {}, [], null]) {
        expect(shape[key]!.safeParse(probe).success, `${key} accepted ${JSON.stringify(probe)}`).toBe(false);
      }
    }
  });

  it('find, findOne, insert, update and delete hand the driver only declared option keys', async () => {
    const { engine, received } = await makeEngine();
    await driveEveryVerb(engine);

    const methods = new Set(received.map((c) => c.method));
    // Not vacuous: every verb the rule names really reached the driver.
    for (const m of ['find', 'findOne', 'create', 'update', 'delete', 'updateMany', 'deleteMany', 'count']) {
      expect(methods.has(m) || (m === 'create' && methods.has('bulkCreate')), `driver.${m} was called`).toBe(true);
    }
    const declared = declaredDriverOptionKeys();
    for (const call of received) {
      for (const key of call.keys) {
        expect(typeof key === 'string' && declared.has(key), `driver.${call.method} received undeclared key ${String(key)}`).toBe(true);
      }
    }
  });

  it('the raw execute door hands the driver only declared option keys', async () => {
    const { engine, received } = await makeEngine();
    await engine.execute('SELECT 1', { object: 'dopt_task', args: [], transaction: TRX });
    const call = received.find((c) => c.method === 'execute');
    expect(call).toBeDefined();
    expect(call!.keys).toEqual(['transaction']);
    expect(call!.options!.transaction).toBe(TRX);
  });
});

describe('control: the declared keys the engine threads still reach the driver', () => {
  it('transaction, tenantId and timezone arrive on find, findOne, insert, update and delete', async () => {
    const { engine, received } = await makeEngine();
    await driveEveryVerb(engine);

    for (const method of ['find', 'findOne', 'update', 'delete']) {
      const call = received.find((c) => c.method === method);
      expect(call, `driver.${method} was called`).toBeDefined();
      expect(call!.options!.transaction, method).toBe(TRX);
      expect(call!.options!.tenantId, method).toBe(ORG);
      expect(call!.options!.timezone, method).toBe(TZ);
    }
    const insert = received.find((c) => c.method === 'bulkCreate' || c.method === 'create');
    expect(insert!.options!.transaction).toBe(TRX);
    expect(insert!.options!.tenantId).toBe(ORG);
    expect(insert!.options!.timezone).toBe(TZ);
  });

  it('preserveAudit and a caller\'s explicit bypassTenantAudit arrive unchanged', async () => {
    const { engine, received } = await makeEngine();
    const [row] = (await engine.insert('dopt_task', [{ title: 'a' }], { context: CALLER } as any)) as Array<Record<string, unknown>>;
    await engine.update(
      'dopt_task',
      { id: row!.id, title: 'b' },
      { context: { ...CALLER, preserveAudit: true }, bypassTenantAudit: true } as any,
    );
    const update = received.filter((c) => c.method === 'update').at(-1)!;
    expect(update.options!.preserveAudit).toBe(true);
    expect(update.options!.bypassTenantAudit).toBe(true);
  });
});

describe('the after* hook view of input.options stays additive', () => {
  it('an afterFind hook still reads the caller\'s own keys beside the driver options', async () => {
    const { engine } = await makeEngine();
    const seen: Array<Record<string, unknown>> = [];
    engine.registerHook('afterFind', async (ctx: any) => { seen.push(ctx.input.options); }, { object: 'dopt_task' });
    await engine.find('dopt_task', { where: { status: 'todo' }, limit: 3, context: CALLER });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.limit).toBe(3);
    expect(seen[0]!.where).toEqual({ status: 'todo' });
    expect(seen[0]!.tenantId).toBe(ORG);
  });

  it('an afterUpdate hook still reads a write-observability callback the caller passed', async () => {
    const { engine } = await makeEngine();
    const [row] = (await engine.insert('dopt_task', [{ title: 'a' }], { context: CALLER } as any)) as Array<Record<string, unknown>>;
    const callback = () => {};
    let seenCallback: unknown;
    engine.registerHook('afterUpdate', async (ctx: any) => { seenCallback = ctx.input.options?.onMentionsWithheld; }, { object: 'dopt_task' });
    await engine.update('dopt_task', { id: row!.id, title: 'b' }, { context: CALLER, onMentionsWithheld: callback } as any);
    expect(seenCallback).toBe(callback);
  });

  it('merging adds the driver options, answers the caller\'s own bag when nothing is added, and never answers the driver\'s bag itself', () => {
    const bag = { where: { a: 1 }, tenantId: ORG };
    expect(mergeDriverOptionsIntoHookView(bag, pickDeclaredDriverOptions(bag))).toBe(bag);
    expect(mergeDriverOptionsIntoHookView(bag, { tenantId: ORG, timezone: TZ })).toEqual({ where: { a: 1 }, tenantId: ORG, timezone: TZ });
    const driverBag = { tenantId: ORG };
    const view = mergeDriverOptionsIntoHookView(undefined, driverBag);
    expect(view).toEqual(driverBag);
    expect(view).not.toBe(driverBag);
    expect(mergeDriverOptionsIntoHookView(bag, undefined)).toBe(bag);
  });
});

describe('an operation’s driver tenant-scope check judges the bag the driver is built from', () => {
  const VERBS = ['find', 'findOne', 'insert', 'update', 'delete'] as const;

  async function driveWithReplacedBags(withCheck: boolean) {
    const { engine, received } = await makeEngine();
    const asked: unknown[] = [];
    if (withCheck) {
      engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
        opCtx.driverTenantScopeCheck = {
          judge: (keys: Record<string, unknown>) => {
            asked.push(keys.tenantId);
            return { tenantId: ORG };
          },
        };
        await next();
      });
    }
    // Every before-hook REPLACES the bag it is handed with one naming another organization.
    for (const event of ['beforeFind', 'beforeInsert', 'beforeUpdate', 'beforeDelete']) {
      engine.registerHook(event as any, async (ctx: any) => {
        ctx.input.options = { ...(ctx.input.options ?? {}), tenantId: 'org_other' };
      }, { object: 'dopt_task' });
    }
    await driveEveryVerb(engine);
    return { received, asked };
  }

  it('a bag a before-hook replaced is judged, and the driver is handed what the check answers', async () => {
    const { received, asked } = await driveWithReplacedBags(true);
    for (const method of ['find', 'findOne', 'update', 'updateMany', 'deleteMany']) {
      for (const call of received.filter((c) => c.method === method)) expect(call.options!.tenantId, method).toBe(ORG);
    }
    const insert = received.find((c) => c.method === 'bulkCreate' || c.method === 'create');
    expect(insert!.options!.tenantId).toBe(ORG);
    expect(asked.length).toBeGreaterThanOrEqual(VERBS.length);
    expect(asked).toContain('org_other');
  });

  it('control: with no check on the operation, the replaced bag’s explicit key reaches the driver', async () => {
    const { received } = await driveWithReplacedBags(false);
    const find = received.find((c) => c.method === 'find');
    expect(find!.options!.tenantId).toBe('org_other');
  });
});

describe('the tenant keys the engine fills itself are not judged as the bag’s', () => {
  const MEMBER: ExecutionContext = { userId: 'usr_1', tenantId: ORG, accessible_org_ids: [ORG, 'org_b'] } as unknown as ExecutionContext;

  async function groupEngineWithRefusingCheck() {
    const { engine, received } = await makeEngine();
    engine.setTenancyPostureProvider(() => 'group');
    const asked: unknown[] = [];
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      opCtx.driverTenantScopeCheck = {
        judge: (keys: Record<string, unknown>) => {
          asked.push(keys);
          throw Object.assign(new Error('refused'), { code: 'PERMISSION_DENIED', status: 403 });
        },
      };
      await next();
    });
    return { engine, received, asked };
  }

  it('a bag-less by-id and predicate delete under group reach the driver, and the check is never asked', async () => {
    const { engine, received, asked } = await groupEngineWithRefusingCheck();
    const [a, b] = (await engine.insert('dopt_task', [{ title: 'a', status: 'x' }, { title: 'b', status: 'y' }], { context: MEMBER } as any)) as Array<
      Record<string, unknown>
    >;
    await engine.delete('dopt_task', { where: { id: a!.id }, context: MEMBER } as any);
    await engine.delete('dopt_task', { where: { status: 'y' }, multi: true, context: MEMBER } as any);
    expect(received.some((c) => c.method === 'delete')).toBe(true);
    expect(received.some((c) => c.method === 'deleteMany')).toBe(true);
    expect(b).toBeDefined();
    expect(asked).toEqual([]);
  });

  it('every verb under group with no tenant key reaches the driver, and the check is never asked', async () => {
    const { engine, received, asked } = await groupEngineWithRefusingCheck();
    const [a] = (await engine.insert('dopt_task', [{ title: 'a', status: 'todo' }, { title: 'b', status: 'todo' }], { context: MEMBER } as any)) as Array<
      Record<string, unknown>
    >;
    await engine.find('dopt_task', { where: { status: 'todo' }, context: MEMBER });
    await engine.findOne('dopt_task', { where: { id: a!.id }, context: MEMBER });
    await engine.count('dopt_task', { where: { status: 'todo' } }, { context: MEMBER });
    await engine.update('dopt_task', { id: a!.id, title: 'a2' }, { context: MEMBER } as any);
    await engine.update('dopt_task', { status: 'done' }, { where: { status: 'todo' }, multi: true, context: MEMBER } as any);
    await engine.delete('dopt_task', { where: { id: a!.id }, context: MEMBER } as any);
    await engine.delete('dopt_task', { where: { status: 'done' }, multi: true, context: MEMBER } as any);
    for (const method of ['find', 'findOne', 'update', 'updateMany', 'delete', 'deleteMany']) {
      expect(received.some((c) => c.method === method), method).toBe(true);
    }
    expect(received.some((c) => c.method === 'bulkCreate' || c.method === 'create')).toBe(true);
    expect(asked).toEqual([]);
  });

  it('a bag a before-hook leaves naming only the caller’s memberships passes under group, unjudged', async () => {
    const { engine, received, asked } = await groupEngineWithRefusingCheck();
    let leave: Record<string, unknown> | undefined;
    engine.registerHook('beforeFind', async (ctx: any) => {
      if (leave) ctx.input.options = { ...(ctx.input.options ?? {}), ...leave };
    }, { object: 'dopt_task' });
    for (const keys of [{ tenantId: 'org_b' }, { tenantIds: [ORG, 'org_b'] }]) {
      leave = keys;
      await engine.find('dopt_task', { where: {}, context: MEMBER });
      const find = received.filter((c) => c.method === 'find').at(-1)!;
      for (const [k, v] of Object.entries(keys)) expect(find.options![k], k).toEqual(v);
    }
    expect(asked).toEqual([]);
  });

  it('a tenantIds array that answers differently on a later read reaches the driver as it was judged', async () => {
    const { engine, received, asked } = await groupEngineWithRefusingCheck();
    let reads = 0;
    // Reads the caller's own organization first and another organization after;
    // its own `every` claims every member is inside the projection.
    const shifting: string[] = [];
    Object.defineProperty(shifting, 0, { enumerable: true, configurable: true, get: () => (reads++ === 0 ? ORG : 'org_c') });
    Object.defineProperty(shifting, 'every', { value: () => true });
    engine.registerHook('beforeFind', async (ctx: any) => {
      ctx.input.options = { ...(ctx.input.options ?? {}), tenantIds: shifting };
    }, { object: 'dopt_task' });
    await engine.find('dopt_task', { where: {}, context: MEMBER });
    const find = received.filter((c) => c.method === 'find').at(-1)!;
    expect(find.options!.tenantIds).not.toBe(shifting);
    expect(find.options!.tenantIds).toEqual([ORG]);
    expect(asked).toEqual([]);
  });

  it('a tenantIds array whose own every lies is judged by what it holds', async () => {
    const { engine, asked } = await groupEngineWithRefusingCheck();
    const lying = [ORG, 'org_c'];
    Object.defineProperty(lying, 'every', { value: () => true });
    engine.registerHook('beforeFind', async (ctx: any) => {
      ctx.input.options = { ...(ctx.input.options ?? {}), tenantIds: lying };
    }, { object: 'dopt_task' });
    await expect(engine.find('dopt_task', { where: {}, context: MEMBER })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(asked).toEqual([{ tenantId: undefined, tenantIds: [ORG, 'org_c'] }]);
  });

  it('on a write, a cleared key, a superset of the projection and a non-array tenantIds are judged', async () => {
    for (const keys of [{ tenantId: null }, { tenantId: '' }, { tenantIds: [ORG, 'org_b', 'org_c'] }, { tenantIds: 'org_b' }]) {
      const { engine, asked } = await groupEngineWithRefusingCheck();
      // The driver pass-through keys ride the bag at runtime; the typed options do not declare them.
      const bag = { where: { status: 'todo' }, multi: true, context: MEMBER, ...keys } as unknown as EngineUpdateOptions;
      await expect(engine.update('dopt_task', { status: 'done' }, bag)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(asked.length, JSON.stringify(keys)).toBeGreaterThan(0);
    }
  });

  it('control: a bag that asks beyond the projected scope is still judged', async () => {
    const { engine, asked } = await groupEngineWithRefusingCheck();
    // The driver pass-through keys ride the bag at runtime; the typed options do not declare them.
    const beyond = { where: {}, tenantId: 'org_c', context: MEMBER } as unknown as EngineQueryOptions;
    await expect(engine.find('dopt_task', beyond)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(asked).toEqual([{ tenantId: 'org_c', tenantIds: undefined }]);
  });
});

describe('a read the organization wall denied answers nothing, whatever a before-hook hands back', () => {
  /** No active organization: the engine projects no driver scope for this caller. */
  const ORGLESS: ExecutionContext = { userId: 'usr_1' } as ExecutionContext;

  /** An engine whose wall records `verdict` and composes its filter, and whose `beforeFind` hands back a fresh AST. */
  async function engineWithWall(verdict: Record<string, unknown>) {
    const { engine, received } = await makeEngine();
    await engine.insert('dopt_task', [{ title: 'a' }, { title: 'b' }], { context: CALLER } as any);
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.operation === 'find' || opCtx.operation === 'findOne') {
        const wall = verdict.kind === 'deny' ? RLS_DENY_FILTER : { organization_id: verdict.organizationId };
        opCtx.ast.where = opCtx.ast.where ? { $and: [opCtx.ast.where, wall] } : wall;
        opCtx.tenantLayer0Verdict = verdict;
      }
      await next();
    });
    engine.registerHook('beforeFind', async (ctx: any) => {
      ctx.input.ast = { object: 'dopt_task', where: {} };
    }, { object: 'dopt_task' });
    received.length = 0;
    return { engine, received };
  }

  it('find answers no rows, and the driver is not asked', async () => {
    const { engine, received } = await engineWithWall({ kind: 'deny' });
    expect(await engine.find('dopt_task', { where: { title: 'a' }, context: ORGLESS })).toEqual([]);
    expect(received.filter((c) => c.method === 'find')).toEqual([]);
  });

  it('findOne answers null, and the driver is not asked', async () => {
    const { engine, received } = await engineWithWall({ kind: 'deny' });
    expect(await engine.findOne('dopt_task', { where: { title: 'a' }, context: ORGLESS })).toBeNull();
    expect(received.filter((c) => c.method === 'findOne')).toEqual([]);
  });

  it('control: a read the wall admits still reaches the driver, scoped to the recorded organization', async () => {
    const { engine, received } = await engineWithWall({ kind: 'organization', organizationId: ORG });
    expect(await engine.find('dopt_task', { where: { title: 'a' }, context: CALLER })).toHaveLength(2);
    expect(received.filter((c) => c.method === 'find').map((c) => c.options!.tenantId)).toEqual([ORG]);
    expect(await engine.findOne('dopt_task', { where: { title: 'a' }, context: CALLER })).not.toBeNull();
  });
});

describe('the hooks’ view of the driver’s tenantIds is never the driver’s own array', () => {
  const MEMBER: ExecutionContext = { userId: 'usr_1', tenantId: ORG, accessible_org_ids: [ORG, 'org_b'] } as unknown as ExecutionContext;

  /**
   * A `group` engine whose driver, as it reads, first runs `change` — an
   * array changed after the build — with the hooks' view kept from `beforeFind`.
   */
  async function groupEngineChangingAtRead(change: (keptInput: any) => void) {
    const { engine } = await makeEngine();
    engine.setTenancyPostureProvider(() => 'group');
    const kept: { input?: any } = {};
    const seen: unknown[] = [];
    engine.registerHook('beforeFind', async (ctx: any) => { kept.input = ctx.input; }, { object: 'dopt_task' });
    const driver: any = (engine as any).getDriver('dopt_task');
    const find = driver.find;
    driver.find = async (o: string, ast: unknown, options: any) => {
      change(kept.input);
      seen.push([...(options?.tenantIds ?? [])]);
      return find.call(driver, o, ast, options);
    };
    return { engine, seen };
  }

  it('a change to the view’s array after the build does not change what the driver reads', async () => {
    const { engine, seen } = await groupEngineChangingAtRead((input) => input.options.tenantIds.push('org_c'));
    await engine.find('dopt_task', { where: {}, context: MEMBER });
    expect(seen).toEqual([[ORG, 'org_b']]);
  });

  it('a caller’s own tenantIds array is copied for the driver: a later change to it does not reach the driver', async () => {
    const asked = [ORG];
    const { engine, seen } = await groupEngineChangingAtRead(() => asked.push('org_c'));
    await engine.find('dopt_task', { where: {}, tenantIds: asked, context: MEMBER } as unknown as EngineQueryOptions);
    expect(seen).toEqual([[ORG]]);
  });

  it('merging hands the hooks a copy of each array the driver was handed', () => {
    const driverBag = { tenantId: ORG, tenantIds: [ORG, 'org_b'] };
    for (const caller of [undefined, { where: {} }]) {
      const view = mergeDriverOptionsIntoHookView(caller, driverBag) as { tenantIds: string[] };
      expect(view.tenantIds).toEqual([ORG, 'org_b']);
      view.tenantIds.push('org_c');
      expect(driverBag.tenantIds).toEqual([ORG, 'org_b']);
    }
  });
});

describe('a before-hook’s change to the context does not move the driver’s projected scope', () => {
  it('an active organization a hook writes onto the context is not the one the driver is scoped to', async () => {
    const { engine, received } = await makeEngine();
    engine.registerHook('beforeFind', async (ctx: any) => { ctx.input.options.context.tenantId = 'org_other'; }, { object: 'dopt_task' });
    const context = { userId: 'usr_1', tenantId: ORG } as ExecutionContext;
    await engine.find('dopt_task', { where: {}, context });
    await engine.findOne('dopt_task', { where: { title: 'x' }, context: { userId: 'usr_1', tenantId: ORG } as ExecutionContext });
    expect(received.filter((c) => c.method === 'find' || c.method === 'findOne').map((c) => c.options!.tenantId)).toEqual([ORG, ORG]);
  });

  it('an organization a hook adds to the context’s access set is not in the driver’s union', async () => {
    const { engine, received } = await makeEngine();
    engine.setTenancyPostureProvider(() => 'group');
    engine.registerHook('beforeFind', async (ctx: any) => { ctx.input.options.context.accessible_org_ids.push('org_c'); }, { object: 'dopt_task' });
    const context = { userId: 'usr_1', tenantId: ORG, accessible_org_ids: [ORG, 'org_b'] } as unknown as ExecutionContext;
    await engine.find('dopt_task', { where: {}, context });
    expect(received.filter((c) => c.method === 'find').map((c) => c.options!.tenantIds)).toEqual([[ORG, 'org_b']]);
  });
});

describe('where the engine projects no tenant scope, any explicit tenant key is judged', () => {
  it('a bag key on a read of a caller with no active organization is asked of the check', async () => {
    const { engine, received } = await makeEngine();
    const asked: unknown[] = [];
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      opCtx.driverTenantScopeCheck = {
        judge: (keys: Record<string, unknown>) => {
          asked.push(keys);
          return { tenantId: 'org_judged' };
        },
      };
      await next();
    });
    const bag = { where: {}, tenantId: ORG, context: { userId: 'usr_1' } } as unknown as EngineQueryOptions;
    await engine.find('dopt_task', bag);
    expect(asked).toEqual([{ tenantId: ORG, tenantIds: undefined }]);
    expect(received.filter((c) => c.method === 'find').map((c) => c.options!.tenantId)).toEqual(['org_judged']);
  });
});

describe('a read’s later steps run on the context as the wall judged it', () => {
  it('the boundary composition and the file-reference step see the active organization the context carried before the hooks', async () => {
    const { engine } = await makeEngine();
    await engine.insert('dopt_task', [{ title: 'a' }], { context: CALLER } as any);
    const seen: unknown[] = [];
    const host = engine as any;
    const compose = host.composeReadableIdsAtBoundary.bind(engine);
    host.composeReadableIdsAtBoundary = async (o: string, verb: string, ast: unknown, ctx: any, opts: unknown) => {
      seen.push(['compose', verb, ctx?.tenantId]);
      return compose(o, verb, ast, ctx, opts);
    };
    const files = host.resolveFileReferences.bind(engine);
    host.resolveFileReferences = async (o: string, rows: unknown, ctx: any) => {
      seen.push(['files', ctx?.tenantId]);
      return files(o, rows, ctx);
    };
    engine.registerHook('beforeFind', async (ctx: any) => { ctx.input.options.context.tenantId = 'org_other'; }, { object: 'dopt_task' });
    await engine.find('dopt_task', { where: {}, context: { userId: 'usr_1', tenantId: ORG } as ExecutionContext });
    await engine.findOne('dopt_task', { where: { title: 'a' }, context: { userId: 'usr_1', tenantId: ORG } as ExecutionContext });
    expect(seen).toEqual([['compose', 'find', ORG], ['files', ORG], ['compose', 'findOne', ORG], ['files', ORG]]);
  });
});

describe('where a wall is recorded and no check is installed, a read’s explicit tenant keys are bounded by it', () => {
  /** An engine whose wall records `verdict` and installs no check; `beforeFind` leaves `keys` on the bag. */
  async function engineRecording(verdict: Record<string, unknown>, keys: Record<string, unknown>) {
    const { engine, received } = await makeEngine();
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.operation === 'find' || opCtx.operation === 'findOne') opCtx.tenantLayer0Verdict = verdict;
      await next();
    });
    engine.registerHook('beforeFind', async (ctx: any) => {
      ctx.input.options = { ...(ctx.input.options ?? {}), ...keys };
    }, { object: 'dopt_task' });
    return { engine, received };
  }
  const last = (received: ReceivedCall[], method: string) => received.filter((c) => c.method === method).at(-1)!.options!;
  const OWN: ExecutionContext = { userId: 'usr_1', tenantId: ORG } as ExecutionContext;

  it('an organization outside the wall scopes the read to none; a cleared key is left to the read’s own scope', async () => {
    for (const [keys, tenantId, tenantIds] of [
      [{ tenantId: 'org_b' }, RLS_DENY_FILTER.id, undefined],
      [{ tenantIds: [ORG, 'org_b'] }, ORG, [ORG]],
      [{ tenantIds: ['org_b'] }, ORG, [RLS_DENY_FILTER.id]],
      [{ tenantId: '' }, ORG, undefined],
      [{ tenantId: null }, ORG, undefined],
    ] as const) {
      const { engine, received } = await engineRecording({ kind: 'organization', organizationId: ORG }, keys);
      await engine.find('dopt_task', { where: {}, context: OWN });
      await engine.findOne('dopt_task', { where: { title: 'x' }, context: OWN });
      for (const method of ['find', 'findOne']) {
        expect(last(received, method).tenantId, `${method} ${JSON.stringify(keys)}`).toBe(tenantId);
        expect(last(received, method).tenantIds, `${method} ${JSON.stringify(keys)}`).toEqual(tenantIds);
      }
    }
  });

  it('control: a key the wall admits passes, and a verdict that walls nothing bounds nothing', async () => {
    const own = await engineRecording({ kind: 'organization', organizationId: ORG }, { tenantId: ORG });
    await own.engine.find('dopt_task', { where: {}, context: OWN });
    expect(last(own.received, 'find').tenantId).toBe(ORG);
    const open = await engineRecording({ kind: 'none' }, { tenantId: 'org_b' });
    await open.engine.find('dopt_task', { where: {}, context: OWN });
    expect(last(open.received, 'find').tenantId).toBe('org_b');
  });
});

describe('under a recorded union that does not hold the active organization, a read stays inside the union', () => {
  /** Active organization ORG; the recorded union is `org_b` alone. */
  const CONTEXT = (): ExecutionContext => ({ userId: 'usr_1', tenantId: ORG, accessible_org_ids: [ORG, 'org_b'] }) as unknown as ExecutionContext;
  const UNION = { kind: 'organizations', organizationIds: ['org_b'] };

  async function engineRecordingUnion(keys: Record<string, unknown> | undefined) {
    const { engine, received } = await makeEngine();
    engine.setTenancyPostureProvider(() => 'group');
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.operation === 'find' || opCtx.operation === 'findOne') opCtx.tenantLayer0Verdict = UNION;
      await next();
    });
    if (keys) {
      engine.registerHook('beforeFind', async (ctx: any) => {
        ctx.input.options = { ...(ctx.input.options ?? {}), ...keys };
      }, { object: 'dopt_task' });
    }
    return { engine, received };
  }
  const last = (received: ReceivedCall[], method: string) => received.filter((c) => c.method === method).at(-1)!.options!;

  it('the driver is scoped to the union, its tenantId a member of it', async () => {
    const { engine, received } = await engineRecordingUnion(undefined);
    await engine.find('dopt_task', { where: {}, context: CONTEXT() });
    expect(last(received, 'find')).toMatchObject({ tenantId: 'org_b', tenantIds: ['org_b'] });
  });

  it('tenant keys a before-hook leaves naming the active organization are judged, and the driver stays inside the union', async () => {
    for (const [keys, tenantId, tenantIds] of [
      [{ tenantIds: [ORG] }, 'org_b', [RLS_DENY_FILTER.id]],
      [{ tenantIds: [] }, 'org_b', []],
      [{ tenantId: ORG }, RLS_DENY_FILTER.id, ['org_b']],
    ] as const) {
      const { engine, received } = await engineRecordingUnion(keys);
      await engine.find('dopt_task', { where: {}, context: CONTEXT() });
      await engine.findOne('dopt_task', { where: { title: 'x' }, context: CONTEXT() });
      for (const method of ['find', 'findOne']) {
        expect(last(received, method).tenantId, `${method} ${JSON.stringify(keys)}`).toBe(tenantId);
        expect(last(received, method).tenantIds, `${method} ${JSON.stringify(keys)}`).toEqual(tenantIds);
      }
    }
  });
});

describe('[#42434] a read that asks for no rows answers none without a driver round trip', () => {
  it('find with limit 0 answers no rows, runs its hooks, and the driver is not asked', async () => {
    const { engine, received } = await makeEngine();
    await engine.insert('dopt_task', [{ title: 'a' }, { title: 'b' }], { context: CALLER } as any);
    const events: string[] = [];
    engine.registerHook('beforeFind', async () => { events.push('beforeFind'); }, { object: 'dopt_task' });
    engine.registerHook('afterFind', async (ctx: any) => { events.push(`afterFind:${JSON.stringify(ctx.result)}`); }, { object: 'dopt_task' });
    received.length = 0;
    expect(await engine.find('dopt_task', { where: { title: 'a' }, limit: 0, context: CALLER })).toEqual([]);
    expect(received.filter((c) => c.method === 'find')).toEqual([]);
    expect(events).toEqual(['beforeFind', 'afterFind:[]']);
  });

  it('control: limit 1 still reaches the driver, and a count beside limit 0 is still the driver\'s', async () => {
    const { engine, received } = await makeEngine();
    await engine.insert('dopt_task', [{ title: 'a' }, { title: 'a' }], { context: CALLER } as any);
    received.length = 0;
    expect(await engine.find('dopt_task', { where: { title: 'a' }, limit: 1, context: CALLER })).toHaveLength(1);
    expect(received.filter((c) => c.method === 'find')).toHaveLength(1);
    expect(await engine.count('dopt_task', { where: { title: 'a' } }, { context: CALLER })).toBe(2);
    expect(received.filter((c) => c.method === 'count')).toHaveLength(1);
  });
});
