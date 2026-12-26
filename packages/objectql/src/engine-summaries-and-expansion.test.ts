// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [objectstack#42686] `expandRelatedRecords` reads each target once and
 * concurrently.
 *
 * A record page's follow-up asks `$expand` for the reference fields of every
 * related list, and the engine resolved them in a `for` loop that awaited one
 * full `find` per field: several fields that point at the same object (an
 * owner, a creator, a modifier — all `sys_user`) read that object once each,
 * and every read waited for the one before it.
 *
 * Pinned here, on a real `ObjectQL` engine over an in-memory stub driver:
 *  - fields that ask the same target the same question share ONE `id $in`
 *    read over the union of their ids;
 *  - fields whose sub-read differs (here, the projection) keep a read each;
 *  - reads of different targets are in flight together outside a
 *    transaction, and one at a time inside one (one handle, one operation);
 *  - the merged read takes the referenced object's security exactly as the
 *    per-field reads did: one `find` through the middleware chain, tagged
 *    `__expandRead`, with the caller's context — and the answer the caller
 *    gets is byte-identical to expanding each field on its own;
 *  - a failed merged read keeps every member field's bare ids.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';

const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    email: { name: 'email', label: 'Email', type: 'text' as const },
  },
};

const account = {
  name: 'xp_account',
  label: 'Account',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
  },
};

const deal = {
  name: 'xp_deal',
  label: 'Deal',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
    owner_id: { name: 'owner_id', label: 'Owner', type: 'lookup' as const, reference: 'sys_user' },
    reviewer_id: { name: 'reviewer_id', label: 'Reviewer', type: 'lookup' as const, reference: 'sys_user' },
    watchers: { name: 'watchers', label: 'Watchers', type: 'user' as const, reference: 'sys_user', multiple: true },
    account_id: { name: 'account_id', label: 'Account', type: 'lookup' as const, reference: 'xp_account' },
  },
};

/** Every `find` the driver is handed, in arrival order, with the in-flight high-water mark. */
interface DriverLog {
  finds: Array<{ object: string; where: unknown }>;
  maxInFlight: number;
}

function makeStubDriver(opts: { delayMs?: number; failObject?: string } = {}) {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (obj: string) => {
    let s = stores.get(obj);
    if (!s) { s = new Map(); stores.set(obj, s); }
    return s;
  };
  const log: DriverLog = { finds: [], maxInFlight: 0 };
  let inFlight = 0;
  const matches = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and') {
        if (!Array.isArray(v) || !v.every((w: any) => matches(row, w))) return false;
        continue;
      }
      if (k.startsWith('$')) throw new Error(`stub driver does not implement the '${k}' combinator`);
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
        if (!(v as any).$in.map(String).includes(String(row[k]))) return false;
        continue;
      }
      const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
      if ((row[k] ?? null) !== (expected ?? null)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(object: string, ast: any) {
      const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      // Honours a projection exactly, as `SqlDriver` does (#7537).
      const fields: string[] | undefined = Array.isArray(ast?.fields) && ast.fields.length > 0 ? ast.fields : undefined;
      return page.map((r) => (fields ? Object.fromEntries(fields.map((f) => [f, r[f]])) : { ...r }));
    },
    async findOne(object: string, ast: any) {
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      const row = { ...data };
      storeFor(object).set(String(data.id), row);
      return row;
    },
    async update() { return null; },
    async delete() { return true; },
    async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
    async bulkCreate() { return []; },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  // The instrumentation wraps the store read: every call is logged with the
  // in-flight high-water mark, a target read can be slowed (so overlap is
  // observable) or made to fail.
  const storeFind = driver.find.bind(driver);
  driver.find = async (object: string, ast: any) => {
    log.finds.push({ object, where: ast?.where });
    inFlight += 1;
    log.maxInFlight = Math.max(log.maxInFlight, inFlight);
    try {
      if (opts.delayMs && object !== 'xp_deal') await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.failObject === object) throw new Error(`store for ${object} is unreachable`);
      return await storeFind(object, ast);
    } finally {
      inFlight -= 1;
    }
  };
  return { driver, stores, log };
}

const CALLER = { userId: 'usr_caller' };

async function bootEngine(opts: { delayMs?: number; failObject?: string } = {}) {
  const engine = new ObjectQL();
  const made = makeStubDriver(opts);
  engine.registerDriver(made.driver, true);
  await engine.init();
  engine.registry.registerObject(sysUser as any, 'test-package');
  engine.registry.registerObject(account as any, 'test-package');
  engine.registry.registerObject(deal as any, 'test-package');
  made.stores.set('sys_user', new Map([
    ['u1', { id: 'u1', name: 'Ada', email: 'ada@example.test' }],
    ['u2', { id: 'u2', name: 'Bo', email: 'bo@example.test' }],
    ['u3', { id: 'u3', name: 'Cy', email: 'cy@example.test' }],
  ]));
  made.stores.set('xp_account', new Map([
    ['a1', { id: 'a1', name: 'Acme' }],
  ]));
  made.stores.set('xp_deal', new Map([
    ['d1', { id: 'd1', title: 'One', owner_id: 'u1', reviewer_id: 'u2', watchers: ['u3', 'u1'], account_id: 'a1' }],
    ['d2', { id: 'd2', title: 'Two', owner_id: 'u2', reviewer_id: 'u3', watchers: [], account_id: 'a1' }],
  ]));
  return { engine, ...made };
}

const findsOf = (log: DriverLog, object: string) => log.finds.filter((f) => f.object === object);

/** The `id $in` list a sub-read asked, sorted (the merged read's order is the union's). */
const idsAsked = (where: any): string[] => [...(where?.id?.$in ?? [])].map(String).sort();

describe('[objectstack#42686] expansion reads a target once, and every target at once', () => {
  let booted: Awaited<ReturnType<typeof bootEngine>>;

  beforeEach(async () => {
    booted = await bootEngine();
  });

  it('three fields pointing at sys_user share ONE id $in read over the union of their ids', async () => {
    const rows: any[] = await booted.engine.find('xp_deal', {
      expand: { owner_id: { object: 'owner_id' }, reviewer_id: { object: 'reviewer_id' }, watchers: { object: 'watchers' } },
      context: CALLER,
    });

    const userReads = findsOf(booted.log, 'sys_user');
    expect(userReads).toHaveLength(1);
    expect(idsAsked(userReads[0].where)).toEqual(['u1', 'u2', 'u3']);

    const d1 = rows.find((r) => r.id === 'd1');
    const d2 = rows.find((r) => r.id === 'd2');
    expect(d1.owner_id).toMatchObject({ id: 'u1', name: 'Ada' });
    expect(d1.reviewer_id).toMatchObject({ id: 'u2', name: 'Bo' });
    expect(d1.watchers.map((w: any) => w.name)).toEqual(['Cy', 'Ada']);
    expect(d2.owner_id).toMatchObject({ id: 'u2', name: 'Bo' });
    expect(d2.reviewer_id).toMatchObject({ id: 'u3', name: 'Cy' });
    expect(d2.watchers).toEqual([]);
  });

  it('[objectstack#43835] an owner, a creator and an editor asked for the same fields share ONE read of the user object', async () => {
    const PEOPLE = { object: 'sys_user', fields: ['id', 'name'] };
    const rows: any[] = await booted.engine.find('xp_deal', {
      expand: { owner_id: PEOPLE, reviewer_id: PEOPLE, watchers: PEOPLE },
      context: CALLER,
    });

    const userReads = findsOf(booted.log, 'sys_user');
    expect(userReads).toHaveLength(1);
    expect(idsAsked(userReads[0].where)).toEqual(['u1', 'u2', 'u3']);
    const d1 = rows.find((r) => r.id === 'd1');
    expect(d1.owner_id).toEqual({ id: 'u1', name: 'Ada' });
    expect(d1.reviewer_id).toEqual({ id: 'u2', name: 'Bo' });
    expect(d1.watchers).toEqual([{ id: 'u3', name: 'Cy' }, { id: 'u1', name: 'Ada' }]);
  });

  it('a field whose sub-read differs (its projection) keeps a read of its own', async () => {
    const rows: any[] = await booted.engine.find('xp_deal', {
      expand: {
        owner_id: { object: 'owner_id' },
        reviewer_id: { object: 'reviewer_id', fields: ['name'] },
      },
      context: CALLER,
    });

    expect(findsOf(booted.log, 'sys_user')).toHaveLength(2);
    const d1 = rows.find((r) => r.id === 'd1');
    expect(d1.owner_id).toMatchObject({ id: 'u1', name: 'Ada', email: 'ada@example.test' });
    // The projected read strips the join key it added (#7537) and draws no email.
    expect(d1.reviewer_id).toEqual({ name: 'Bo' });
  });

  it('reads of different targets are in flight together, not one after another', async () => {
    const slow = await bootEngine({ delayMs: 25 });
    await slow.engine.find('xp_deal', {
      expand: { owner_id: { object: 'owner_id' }, account_id: { object: 'account_id' } },
      context: CALLER,
    });

    expect(findsOf(slow.log, 'sys_user')).toHaveLength(1);
    expect(findsOf(slow.log, 'xp_account')).toHaveLength(1);
    expect(slow.log.maxInFlight).toBe(2);
  });

  it('inside a transaction the groups are read one at a time: one handle takes one operation at once', async () => {
    // MongoDB refuses parallel operations on one transaction's ClientSession;
    // every group's read carries the caller's handle, and each group swallows
    // its own failure, so overlapping them would silently leave bare ids.
    const slow = await bootEngine({ delayMs: 25 });
    const rows: any[] = await slow.engine.transaction((trxCtx: any) => slow.engine.find('xp_deal', {
      expand: { owner_id: { object: 'owner_id' }, account_id: { object: 'account_id' } },
      context: trxCtx,
    }), CALLER);

    expect(findsOf(slow.log, 'sys_user')).toHaveLength(1);
    expect(findsOf(slow.log, 'xp_account')).toHaveLength(1);
    expect(slow.log.maxInFlight).toBe(1);
    const d1 = rows.find((r) => r.id === 'd1');
    expect(d1.owner_id).toMatchObject({ id: 'u1', name: 'Ada' });
    expect(d1.account_id).toMatchObject({ id: 'a1', name: 'Acme' });
  });

  it('a failed merged read keeps every member field\'s bare ids, and the parent read still answers', async () => {
    const failing = await bootEngine({ failObject: 'sys_user' });
    const rows: any[] = await failing.engine.find('xp_deal', {
      expand: { owner_id: { object: 'owner_id' }, reviewer_id: { object: 'reviewer_id' }, account_id: { object: 'account_id' } },
      context: CALLER,
    });

    const d1 = rows.find((r) => r.id === 'd1');
    expect(d1.owner_id).toBe('u1');
    expect(d1.reviewer_id).toBe('u2');
    expect(d1.account_id).toMatchObject({ id: 'a1', name: 'Acme' });
  });
});

describe('[objectstack#42686] the merged read takes the referenced object\'s security exactly as the per-field reads did', () => {
  /**
   * A stand-in for the security middleware, on the REFERENCED object only:
   * row-level — the caller may not read `u2`; field-level — `email` is
   * masked. It records every sub-read it judges.
   */
  function installSecurity(engine: ObjectQL) {
    const judged: Array<{ object: string; expandRead: boolean; userId: unknown }> = [];
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      await next();
      if (opCtx.object !== 'sys_user' || opCtx.operation !== 'find') return;
      judged.push({ object: opCtx.object, expandRead: opCtx.context?.__expandRead === true, userId: opCtx.context?.userId });
      if (Array.isArray(opCtx.result)) {
        opCtx.result = opCtx.result
          .filter((row: any) => row?.id !== 'u2')
          .map((row: any) => {
            const { email: _email, ...rest } = row;
            return rest;
          });
      }
    });
    return judged;
  }

  const EXPAND = {
    owner_id: { object: 'owner_id' },
    reviewer_id: { object: 'reviewer_id' },
    watchers: { object: 'watchers' },
  };

  it('one sub-read through the middleware, tagged __expandRead, with the caller\'s context', async () => {
    const { engine } = await bootEngine();
    const judged = installSecurity(engine);
    await engine.find('xp_deal', { expand: EXPAND, context: CALLER });
    expect(judged).toEqual([{ object: 'sys_user', expandRead: true, userId: 'usr_caller' }]);
  });

  it('the answer equals expanding each field on its own: refused rows stay bare ids, masked fields stay masked', async () => {
    const together = await bootEngine();
    installSecurity(together.engine);
    const merged: any[] = await together.engine.find('xp_deal', { expand: EXPAND, context: CALLER });

    // The per-field reading: each field expanded by a read of its own.
    const alone = await bootEngine();
    installSecurity(alone.engine);
    const perField: Record<string, any[]> = {};
    for (const [field, ast] of Object.entries(EXPAND)) {
      perField[field] = await alone.engine.find('xp_deal', { expand: { [field]: ast }, context: CALLER });
    }
    expect(findsOf(alone.log, 'sys_user')).toHaveLength(3);

    for (const row of merged) {
      for (const field of Object.keys(EXPAND)) {
        const single = perField[field].find((r) => r.id === row.id);
        expect(JSON.parse(JSON.stringify(row[field]))).toEqual(JSON.parse(JSON.stringify(single[field])));
      }
    }

    // And the security reading itself, spelled out.
    const d1 = merged.find((r) => r.id === 'd1');
    expect(d1.owner_id).toMatchObject({ id: 'u1', name: 'Ada' });
    expect(d1.owner_id).not.toHaveProperty('email');
    expect(d1.reviewer_id).toBe('u2');
    expect(d1.watchers.map((w: any) => (typeof w === 'object' ? w.id : w))).toEqual(['u3', 'u1']);
    const d2 = merged.find((r) => r.id === 'd2');
    expect(d2.owner_id).toBe('u2');
  });
});
