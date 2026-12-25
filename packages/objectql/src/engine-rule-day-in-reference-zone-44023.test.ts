// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #44023 — a rule's `today()` names the day in the write's reference time zone
// (`ExecutionContext.timezone`), as a formula field on the same record does
// (ADR-0053 item 6), on every surface the engine evaluates a predicate over a
// record: validation rules, field rules, option gates, hook conditions and the
// criteria of an assignment rule.
//
// Every predicate below is the same question, "is this day before today()?",
// and every case is an instant at which the UTC calendar gives the opposite
// answer to the zone's. So a surface that drops the zone fails its case, and
// the cases with no zone, or one the engine does not know, hold the UTC day.
//
// Real engine, the suite's in-memory driver shape, a pinned `Date`.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hook } from '@objectstack/spec/data';
import { OWNERSHIP_QUEUE_SOURCE_SLOT } from './assignment-rules.js';
import { CONTEXT_TIMEZONE_SLOT } from './context-timezone.js';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';

const DAY = '2026-03-10';
const PAST = `record.day < today()`;

/** 21:00 on 10 March in Los Angeles; already 11 March in UTC. */
const EVENING_IN_LOS_ANGELES = '2026-03-11T04:00:00.000Z';
/** 02:00 on 11 March in Shanghai; still 10 March in UTC. */
const NIGHT_IN_SHANGHAI = '2026-03-10T18:00:00.000Z';

/** `past`: is {@link DAY} before `today()` for this caller, at this instant? */
const CASES: Array<{ name: string; now: string; timezone?: string; past: boolean }> = [
  { name: 'Los Angeles, where the day is today', now: EVENING_IN_LOS_ANGELES, timezone: 'America/Los_Angeles', past: false },
  { name: 'Shanghai, where the day is yesterday', now: NIGHT_IN_SHANGHAI, timezone: 'Asia/Shanghai', past: true },
  { name: 'no zone, past on the UTC calendar', now: EVENING_IN_LOS_ANGELES, past: true },
  { name: 'no zone, today on the UTC calendar', now: NIGHT_IN_SHANGHAI, past: false },
  { name: 'an unknown zone, past on the UTC calendar', now: EVENING_IN_LOS_ANGELES, timezone: 'Mars/Phobos', past: true },
  { name: 'an unknown zone, today on the UTC calendar', now: NIGHT_IN_SHANGHAI, timezone: 'Mars/Phobos', past: false },
];

function makeDriver() {
  const stores = new Map<string, Map<string, any>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const checkOp = (value: any, cond: any): boolean => {
    if (cond === null || typeof cond !== 'object') return value === cond;
    return Object.entries(cond).every(([op, target]: [string, any]) => {
      if (op === '$eq') return value === target;
      if (op === '$in') return Array.isArray(target) && target.includes(value);
      throw new Error(`fake driver: unsupported operator ${op}`);
    });
  };
  const matches = (row: any, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === '$and') return (v as any[]).every((w) => matches(row, w));
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      return checkOp(row?.[k], v);
    });
  };
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(object: string, ast: any) {
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      n += 1;
      const row = { ...data, id: (data.id as string) ?? `r_${n}` };
      storeFor(object).set(row.id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const row = { ...storeFor(object).get(id), ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      let count = 0;
      for (const row of [...storeFor(object).values()]) {
        if (!matches(row, ast?.where)) continue;
        storeFor(object).set(row.id, { ...row, ...data, id: row.id });
        count += 1;
      }
      return count;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: any) { return Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where)).length; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async beginTransaction() { return { __trx: true }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

const day = { type: 'date' };
const text = { type: 'text' };

/** One object per surface, so no other rule can decide a case. */
const OBJECTS = [
  {
    name: 'ruled',
    fields: { day, note: text, is_past: { type: 'formula', returnType: 'boolean', expression: PAST } },
    validations: [{ type: 'script', name: 'not_past', message: 'The day has passed.', condition: PAST }],
  },
  {
    // The `when` reads the day; the branch always refuses.
    name: 'when_ruled',
    fields: { day, note: text },
    validations: [{
      type: 'conditional', name: 'when_past', message: 'unused', when: PAST,
      then: { type: 'script', name: 'refuse', message: 'The day has passed.', condition: 'true' },
    }],
  },
  {
    // The `when` always holds; the branch reads the day.
    name: 'branch_ruled',
    fields: { day, note: text },
    validations: [{
      type: 'conditional', name: 'always', message: 'unused', when: 'true',
      then: { type: 'script', name: 'not_past', message: 'The day has passed.', condition: PAST },
    }],
  },
  { name: 'locked', fields: { day, amount: { type: 'number', readonlyWhen: PAST }, note: text } },
  { name: 'reasoned', fields: { day, note: text, reason: { type: 'text', requiredWhen: PAST } } },
  { name: 'revealed', fields: { day, note: text, reason: { type: 'text', required: true, visibleWhen: PAST } } },
  {
    name: 'picked',
    fields: { day, state: { type: 'select', options: [{ value: 'open', label: 'Open' }, { value: 'late', label: 'Late', visibleWhen: PAST }] } },
  },
  { name: 'header', fields: { status: text } },
  {
    name: 'line',
    fields: {
      day,
      header: { type: 'master_detail', reference: 'header', readonlyWhen: PAST },
      amount: { type: 'number', readonlyWhen: "parent.status == 'paid'" },
    },
  },
  { name: 'hooked', fields: { day, note: text } },
];

/** An organization's own assignment rules, as plugin-sharing ships them (only the keys the engine reads). */
const AUTHORED_RULE = {
  name: 'sys_assignment_rule',
  fields: { name: text, object_name: text, criteria: text, sort_order: { type: 'number' }, recipient_type: text, recipient_id: text, active: { type: 'boolean' } },
};

/**
 * Two objects whose new rows are routed into the queue `late` when their day
 * has passed: `routed_declared` by an app's rule, `routed_authored` by an
 * organization's own.
 */
function routeLateRows(engine: ObjectQL, storeFor: (object: string) => Map<string, any>): void {
  const shape = { fields: { day, note: text } };
  engine.registry.registerObject({ name: 'routed_declared', ...shape } as any);
  engine.registry.registerObject({ name: 'routed_authored', ...shape } as any);
  engine.registry.registerObject(AUTHORED_RULE as any);
  engine.registerApp({
    id: 'app.routing', name: 'routing', queues: [{ name: 'late', label: 'Late', members: [] }],
    assignmentRules: [{
      name: 'late_declared', label: 'Late', object: 'routed_declared', active: true,
      entries: [{ name: 'late', criteria: PAST, assignTo: { type: 'queue', value: 'late' } }],
    }],
  });
  storeFor('sys_assignment_rule').set('ar_1', {
    id: 'ar_1', organization_id: 'org_a', name: 'late_authored', object_name: 'routed_authored', criteria: PAST,
    sort_order: 0, recipient_type: 'queue', recipient_id: 'late', active: true,
  });
  (engine as any)[OWNERSHIP_QUEUE_SOURCE_SLOT] = () => ({
    resolveQueue: async (name: string) => ({ name, label: name, source: 'declared', organizationId: null, members: [] }),
    expandMembers: async () => [],
  });
}

describe.each(CASES)('today() in a predicate: $name (#44023)', ({ now, timezone, past }) => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];
  const context = { userId: 'u1', positions: [], permissions: [], ...(timezone ? { timezone } : {}) } as any;

  /** Run a write; answer the refusal's findings, or `[]` when it is saved. */
  const refusals = async (write: () => Promise<unknown>): Promise<Array<{ field: string; code: string; reason?: unknown }>> => {
    try {
      await write();
      return [];
    } catch (err: any) {
      expect(err).toMatchObject({ name: 'ValidationError', code: 'VALIDATION_FAILED' });
      return err.fields.map((f: any) => ({ field: f.field, code: f.code, ...(f.constraint?.reason ? { reason: f.constraint.reason } : {}) }));
    }
  };
  /** A preview's findings for its rows, in the shape {@link refusals} answers. */
  const previewed = async (object: string, row: Record<string, unknown>, mode: 'insert' | 'update') => {
    const answer = await engine.validate(object, row, { mode, context });
    return answer.results!.flatMap((r) => r.errors.map((e: any) => ({ field: e.field, code: e.code, ...(e.constraint?.reason ? { reason: e.constraint.reason } : {}) })));
  };
  const seed = (object: string, ...rows: Array<Record<string, unknown> & { id: string }>) => {
    for (const row of rows) storeFor(object).set(row.id, { ...row });
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    engine = new ObjectQL();
    const d = makeDriver();
    storeFor = d.storeFor;
    engine.registerDriver(d.driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object as any);
  });
  afterEach(() => { vi.useRealTimers(); });

  describe.each(['ruled', 'when_ruled', 'branch_ruled'])('the rule of `%s`', (object) => {
    const field = '_record';
    const expected = past ? [{ field, code: 'rule_violation' }] : [];

    it('through an insert, single and batch, and its preview', async () => {
      expect(await refusals(() => engine.insert(object, { day: DAY }, { context }))).toEqual(expected);
      expect(await refusals(() => engine.insert(object, [{ day: DAY }], { context }))).toEqual(expected);
      expect(storeFor(object).size).toBe(past ? 0 : 2);
      expect(await previewed(object, { day: DAY }, 'insert')).toEqual(expected);
    });

    it('through an update by id, and its preview', async () => {
      seed(object, { id: 'a', day: '2026-12-31', note: null });
      expect(await refusals(() => engine.update(object, { id: 'a', day: DAY }, { context }))).toEqual(expected);
      expect(storeFor(object).get('a').day).toBe(past ? '2026-12-31' : DAY);
      expect(await previewed(object, { id: 'a', day: DAY }, 'update')).toEqual(expected);
    });

    it('through a multi-row update, on the days the rows already hold', async () => {
      seed(object, { id: 'a', day: DAY, note: null }, { id: 'b', day: DAY, note: null });
      expect(await refusals(() => engine.update(object, { note: 'x' }, { where: { day: DAY }, multi: true, context }))).toEqual(expected);
      expect([...storeFor(object).values()].map((r) => r.note)).toEqual(past ? [null, null] : ['x', 'x']);
    });
  });

  it('the formula field on the same record gives the same answer', async () => {
    seed('ruled', { id: 'a', day: DAY, note: null });
    const row = await engine.findOne('ruled', { where: { id: 'a' }, context });
    expect(row!.is_past).toBe(past);
  });

  describe('`readonlyWhen`', () => {
    const kept = past ? 1 : 2;

    it('through an update by id, and the lock question asked without a write', async () => {
      seed('locked', { id: 'a', day: DAY, amount: 1 });
      expect(await engine.judgeFieldWriteLock('locked', 'a', 'amount', { context })).toEqual(past ? expect.objectContaining({ reason: 'readonly_when' }) : null);
      await engine.update('locked', { id: 'a', amount: 2, note: 'x' }, { context });
      expect(storeFor('locked').get('a')).toMatchObject({ amount: kept, note: 'x' });
    });

    it('through a multi-row update', async () => {
      seed('locked', { id: 'a', day: DAY, amount: 1 }, { id: 'b', day: DAY, amount: 1 });
      await engine.update('locked', { amount: 2, note: 'x' }, { where: { day: DAY }, multi: true, context });
      expect([...storeFor('locked').values()].map((r) => [r.amount, r.note])).toEqual([[kept, 'x'], [kept, 'x']]);
    });

    // The master-detail reference's own lock is judged first, to learn which
    // header the row lands on. Unlocked, the row lands on the paid header and
    // its amount is frozen; locked, it stays under the open one and is not.
    const landed = past ? { header: 'open', amount: 2 } : { header: 'paid', amount: 1 };

    it('on a master-detail reference, through an update by id', async () => {
      seed('header', { id: 'open', status: 'open' }, { id: 'paid', status: 'paid' });
      seed('line', { id: 'a', day: DAY, header: 'open', amount: 1 });
      await engine.update('line', { id: 'a', header: 'paid', amount: 2 }, { context });
      expect(storeFor('line').get('a')).toMatchObject(landed);
    });

    it('on a master-detail reference, through a multi-row update', async () => {
      seed('header', { id: 'open', status: 'open' }, { id: 'paid', status: 'paid' });
      seed('line', { id: 'a', day: DAY, header: 'open', amount: 1 }, { id: 'b', day: DAY, header: 'open', amount: 1 });
      await engine.update('line', { header: 'paid', amount: 2 }, { where: { day: DAY }, multi: true, context });
      expect([...storeFor('line').values()]).toEqual([expect.objectContaining(landed), expect.objectContaining(landed)]);
    });
  });

  describe('`requiredWhen`', () => {
    it('asks for the value on an insert', async () => {
      expect(await refusals(() => engine.insert('reasoned', { day: DAY }, { context })))
        .toEqual(past ? [{ field: 'reason', code: 'required' }] : []);
    });

    it('lets a row that already lacked it rest: the stored row is judged on the same day', async () => {
      seed('reasoned', { id: 'a', day: DAY, note: null, reason: null });
      expect(await refusals(() => engine.update('reasoned', { id: 'a', note: 'x' }, { context }))).toEqual([]);
    });
  });

  it('a required field\'s `visibleWhen` asks for the value only where it is shown', async () => {
    expect(await refusals(() => engine.insert('revealed', { day: DAY }, { context })))
      .toEqual(past ? [{ field: 'reason', code: 'required' }] : []);
  });

  it('an option\'s `visibleWhen` offers it only where it is shown', async () => {
    const found = await refusals(() => engine.insert('picked', { day: DAY, state: 'late' }, { context }));
    expect(found.map((f) => [f.field, f.reason])).toEqual(past ? [] : [['state', undefined]]);
  });

  describe('a hook condition', () => {
    const bind = (event: string, condition: string): string[] => {
      const ran: string[] = [];
      bindHooksToEngine(engine, [{
        name: `on_${event.toLowerCase()}`, object: 'hooked', events: [event], condition,
        handler: () => { ran.push(event); },
      } as unknown as Hook], { packageId: 'app:t', logger: { debug() {}, info() {}, warn() {}, error() {} } as any });
      return ran;
    };

    it.each(['beforeInsert', 'afterInsert'])('on %s', async (event) => {
      const ran = bind(event, PAST);
      await engine.insert('hooked', { day: DAY }, { context });
      expect(ran).toEqual(past ? [event] : []);
    });

    it.each(['beforeUpdate', 'afterUpdate'])('on %s, by id and once per row of a multi-row update', async (event) => {
      seed('hooked', { id: 'a', day: DAY, note: null }, { id: 'b', day: DAY, note: null });
      const ran = bind(event, PAST);
      await engine.update('hooked', { id: 'a', note: 'x' }, { context });
      expect(ran).toEqual(past ? [event] : []);
      await engine.update('hooked', { note: 'y' }, { where: { day: DAY }, multi: true, context });
      expect(ran).toEqual(past ? [event, event, event] : []);
    });

    it('on a read, which binds no record', async () => {
      const ran = bind('beforeFind', `date("${DAY}") < today()`);
      await engine.find('hooked', { context });
      expect(ran).toEqual(past ? ['beforeFind'] : []);
    });
  });

  // An assignment rule is evaluated on an insert only, for a row that lands in
  // an organization; an update routes nothing.
  it.each(['routed_declared', 'routed_authored'])('an assignment rule\'s criteria on `%s`, through an insert, single and batch', async (object) => {
    routeLateRows(engine, storeFor);
    const inOrg = { ...context, tenantId: 'org_a' };
    await engine.insert(object, { day: DAY }, { context: inOrg });
    await engine.insert(object, [{ day: DAY }, { day: '2026-03-01' }], { context: inOrg });
    const queue = past ? 'late' : null;
    expect([...storeFor(object).values()].map((r) => r.queue ?? null)).toEqual([queue, queue, 'late']);
  });
});

describe('today() in a predicate, with no execution context at all (#44023)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is the UTC day for a rule and for a hook condition', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(NIGHT_IN_SHANGHAI) });
    const engine = new ObjectQL();
    const { driver } = makeDriver();
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object as any);
    const ran: string[] = [];
    bindHooksToEngine(engine, [{
      name: 'past', object: 'ruled', events: ['beforeInsert'], condition: PAST, handler: () => { ran.push('past'); },
    } as unknown as Hook], { packageId: 'app:t', logger: { debug() {}, info() {}, warn() {}, error() {} } as any });

    await engine.insert('ruled', { day: DAY });
    expect(ran).toEqual([]);
    await expect(engine.insert('when_ruled', { day: '2026-03-09' })).rejects.toMatchObject({ name: 'ValidationError', code: 'VALIDATION_FAILED' });
  });
});

/**
 * #44620: a context built without a zone. The write takes the organization's
 * at the head of its middleware chain; a preview runs no chain and takes it by
 * the same step, so the two judge a row on one day.
 */
describe.each([
  { side: 'Los Angeles, where the day is today', now: EVENING_IN_LOS_ANGELES, zone: 'America/Los_Angeles', past: false },
  { side: 'Shanghai, where the day is yesterday', now: NIGHT_IN_SHANGHAI, zone: 'Asia/Shanghai', past: true },
])('a preview for a context with no zone, in an organization in $side (#44620)', ({ now, zone, past }) => {
  let engine: ObjectQL;
  let storeFor: ReturnType<typeof makeDriver>['storeFor'];
  /** Every context the organization's zone was asked for. */
  let asked: any[];
  const person = { userId: 'u1', positions: [], permissions: [] } as any;
  const system = { isSystem: true, positions: [], permissions: [] } as any;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    engine = new ObjectQL();
    const d = makeDriver();
    storeFor = d.storeFor;
    engine.registerDriver(d.driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object as any);
    // No `due` is sent: the default writes it, and the rule tells which day it wrote.
    engine.registry.registerObject({
      name: 'defaulted',
      fields: { due: { type: 'date', defaultValue: { dialect: 'cel', source: 'today()' } }, note: text },
      validations: [{ type: 'script', name: 'due_by_day', message: 'Due later.', condition: `record.due > date("${DAY}")` }],
    } as any);
    asked = [];
    (engine as any)[CONTEXT_TIMEZONE_SLOT] = async (context: any) => {
      asked.push(context);
      return context.userId || context.isSystem ? { ...context, timezone: zone } : context;
    };
  });
  afterEach(() => { vi.useRealTimers(); });

  const SURFACES = [
    { what: 'a rule, on an insert', object: 'ruled', mode: 'insert', row: { day: DAY } },
    { what: 'a rule, on an update by id', object: 'ruled', mode: 'update', row: { id: 'a', day: DAY } },
    { what: '`requiredWhen`', object: 'reasoned', mode: 'insert', row: { day: DAY } },
    { what: 'a default of `today()`', object: 'defaulted', mode: 'insert', row: { note: 'x' } },
  ] as const;

  /** Whether the preview, and then the write, accept the row. */
  const answers = async ({ object, mode, row }: (typeof SURFACES)[number], context: any) => {
    if (mode === 'update') storeFor(object).set('a', { id: 'a', day: '2026-12-31', note: null });
    const preview = (await engine.validate(object, { ...row }, { mode, context })).valid;
    const write = await engine[mode](object, { ...row }, { context }).then(() => true, (err: any) => {
      expect(err).toMatchObject({ name: 'ValidationError', code: 'VALIDATION_FAILED' });
      return false;
    });
    return { preview, write };
  };

  it.each(SURFACES)('names the organization\'s day, as the write does: $what', async (surface) => {
    for (const context of [person, system]) {
      expect(await answers(surface, context), context.isSystem ? 'system' : 'person').toEqual({ preview: !past, write: !past });
      expect(context, 'the caller\'s context is not written to').not.toHaveProperty('timezone');
    }
  });

  // On the UTC calendar each case is the opposite one.
  it.each([
    { who: 'a person whose context says UTC', context: { ...person, timezone: 'UTC' } },
    { who: 'a context that names nobody', context: { positions: [], permissions: [] } },
    { who: 'no context', context: undefined },
  ])('stays on the UTC day, as the write does, for $who', async ({ context }) => {
    for (const surface of SURFACES) {
      expect(await answers(surface, context), surface.what).toEqual({ preview: past, write: past });
    }
  });

  it('asks for no zone for the system on an object that names no day (#44419)', async () => {
    engine.registry.registerObject({ name: 'dayless', fields: { day, note: text } } as any);
    await engine.validate('dayless', { day: DAY }, { context: system });
    expect(asked).toEqual([]);
  });
});
