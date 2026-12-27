// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32500] `POST /batch` stores the lines of a document with one insert where
 * nothing on the object can tell the difference.
 *
 * What may change is the number of statements. So each behaviour below runs
 * twice on the real route, engine, protocol and SQL driver: as shipped, and on
 * an engine without `rowsSavedTogether`, where every line is stored by itself.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { createRunLength } from './batch-create-runs.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ORDER = {
  name: 't_order',
  label: 'Order',
  fields: {
    name: { type: 'text' },
    status: { type: 'text' },
    total: { type: 'summary', summaryOperations: { object: 't_line', function: 'sum', field: 'amount' } },
  },
};
const LINE = {
  name: 't_line',
  label: 'Line',
  fields: {
    order: { type: 'master_detail', reference: 't_order', deleteBehavior: 'cascade' },
    amount: { type: 'number', max: 1000 },
    code: { type: 'text', unique: 'global' },
    no: { type: 'number' },
    locked: { type: 'text', readonly: true },
    secret_note: { type: 'text', internal: true },
    parent_line: { type: 'lookup', reference: 't_line' },
  },
  validations: [
    { name: 'dear', type: 'script', severity: 'warning', message: 'Large line', condition: 'record.amount > 500' },
    { name: 'negative', type: 'script', severity: 'error', message: 'Not negative', condition: 'record.amount < 0' },
  ],
};
const SYSTEM = { context: { isSystem: true } };
/** An app hook whose body can reach no other record. */
const CANNOT_LOOK = { body: { language: 'js', source: '', capabilities: [] } };
type Rig = Awaited<ReturnType<typeof rig>>;
type Handler = (ctx: any) => Promise<void> | void;

/** An app's hook as the binder registers it. */
const appHook = (r: Rig, event: string, handler: Handler, meta: Record<string, unknown> = {}, object: string | string[] = 't_line') =>
  r.engine.registerHook(event, handler, { object, meta: { name: `h_${event}`, ...meta } });

async function rig(mode: 'together' | 'one by one', objects: unknown[] = [ORDER, LINE]) {
  const engine = new ObjectQL() as any;
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any) as any;
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of objects) engine.registry.registerObject(object);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  if (mode === 'one by one') engine.rowsSavedTogether = undefined;
  // How many rows each insert on the line was handed.
  const inserts: number[] = [];
  const insert = engine.insert.bind(engine);
  engine.insert = (object: string, data: unknown, options: unknown) => {
    if (object === 't_line') inserts.push(Array.isArray(data) ? data.length : 1);
    return insert(object, data, options);
  };

  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(
    http as any, new ObjectStackProtocolImplementation(engine) as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, (async () => engine) as any,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'u1' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/batch')!;
  const batch = async (operations: unknown[]) => {
    const answer: { status: number; body: any; inserts: number[] } = { status: 200, body: undefined, inserts: [] };
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { answer.status = code; return res; },
      json: (body: unknown) => { answer.body = body; return res; },
    };
    inserts.length = 0;
    await route.handler({ method: 'POST', params: {}, query: {}, headers: {}, body: { operations } } as any, res);
    answer.inserts = [...inserts];
    return answer;
  };
  const lines = async (): Promise<any[]> => (await engine.find('t_line', { orderBy: [{ field: 'code', order: 'asc' }] }, SYSTEM));
  const total = async (name = 'o') => (await engine.findOne('t_order', { where: { name } }, SYSTEM))?.total;
  return { engine, rest, batch, lines, total };
}

const header = (name = 'o') => ({ object: 't_order', action: 'create', data: { name } });
const line = (code: string, amount: number, more: Record<string, unknown> = {}) =>
  ({ object: 't_line', action: 'create', data: { order: { $ref: 0 }, code, amount, ...more } });

/** An answer without what two runs of one save never share: ids and times. */
const comparable = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, v) =>
  (['id', 'order', 'parent_line', 'created_at', 'updated_at', 'timestamp', 'requestId'].includes(key) ? undefined
    : typeof v === 'string' ? v.replace(/(?<=^|")(?=.*[a-z])[\w-]{16}(?="|$)/g, 'an id') : v)));

/** Run `scenario` both ways: one answer. Returns the one of the shipped route. */
async function sameEitherWay<T>(scenario: (r: Rig) => Promise<T>, objects?: unknown[]): Promise<T> {
  const alone = await scenario(await rig('one by one', objects));
  const together = await scenario(await rig('together', objects));
  expect(comparable(together)).toEqual(comparable(alone));
  return together;
}

/** A save both ways: the same answer and the same stored rows; `inserts` is how the shipped route stored the lines. */
async function sameSave(operations: unknown[], inserts: number[], prepare: (r: Rig) => void = () => {}, objects?: unknown[]) {
  const sent: number[][] = [];
  const outcome = await sameEitherWay(async (r) => {
    prepare(r);
    const answer = await r.batch(operations);
    sent.push(answer.inserts);
    return { status: answer.status, body: answer.body, rows: await r.lines(), total: await r.total() };
  }, objects);
  expect(sent[1]).toEqual(inserts);
  return outcome;
}

describe('[#32500] POST /batch: the lines of a document in one insert', () => {
  it('stores them with one insert, in order, with the same answer and total', async () => {
    const { status, body, total } = await sameSave([header(), line('a', 1), line('b', 2), line('c', 3)], [3]);
    expect([status, total]).toEqual([200, 6]);
    expect(body.results.map((row: any) => row.code ?? row.name)).toEqual(['o', 'a', 'b', 'c']);
    expect(body.results[1]).not.toHaveProperty('secret_note');
  });

  it('answers what each line lost, was warned of and was told, by its operation', async () => {
    const { body } = await sameSave(
      [header(), line('a', 1), line('b', 600, { locked: 'x' }), line('c', 3)], [3],
      (r) => appHook(r, 'beforeInsert', (ctx) => { if (ctx.input.data.code !== 'b') ctx.notice(`saved ${ctx.input.data.code}`); }, CANNOT_LOOK),
    );
    expect(body.droppedFields).toEqual([expect.objectContaining({ index: 2, fields: ['locked'], reason: 'readonly' })]);
    expect(body.warnings).toEqual([expect.objectContaining({ index: 2, rule: 'dear' })]);
    expect(body.notices).toEqual([{ index: 1, notice: 'saved a' }, { index: 3, notice: 'saved c' }]);
  });

  it('a line of another parent, another operation or an earlier line in it starts another insert', async () => {
    const other = (code: string) => line(code, 1, { order: { $ref: 1 } });
    await sameSave([header(), header('p'), line('a', 1), line('b', 1), other('c'), other('d'), line('e', 1)], [2, 2, 1]);
    // The third line names the second, so it waits for that one to be stored.
    await sameSave([header(), line('a', 1), line('b', 1), line('c', 1, { parent_line: { $ref: 2 } }), line('d', 1)], [2, 2]);
    await sameSave([header(), line('a', 1), { object: 't_order', action: 'update', data: { id: { $ref: 0 }, status: 'x' } }, line('b', 1)], [1, 1]);
  });
});

describe('[#32500] POST /batch: a refused save says what it says one by one', () => {
  const refused = async (operations: unknown[], index: number, prepare?: (r: Rig) => void) => {
    const { status, body, rows, total } = await sameSave(operations, [operations.length - 1, ...Array.from({ length: index }, () => 1)], prepare);
    expect(status).toBeGreaterThanOrEqual(400);
    expect(body.failedOperation ?? body.details?.failedOperation).toEqual({ index, object: 't_line' });
    expect([rows, total]).toEqual([[], undefined]);
    return body;
  };

  it('a rule, a bound, a reference that names nothing', async () => {
    await refused([header(), line('a', 1), line('b', -1), line('c', 1)], 2);
    await refused([header(), line('a', 1), line('b', 1), line('c', 1001)], 3);
    await refused([header(), line('a', 1), line('b', 1, { parent_line: 'nobody' })], 2);
  });

  it('an object that does not exist', async () => {
    const lost = { object: 't_lost', action: 'create', data: {} };
    await sameSave([header(), lost, lost], []);
  });

  it('a line that names an operation the save does not hold', async () => {
    for (const $ref of [-1, 'x']) {
      // Refused before the first insert, so the first run stores no line.
      const { body } = await sameSave([header(), line('a', 1), line('b', 1, { parent_line: { $ref } })], [1]);
      expect([body.code, body.failedOperation.index]).toEqual(['BATCH_UNRESOLVED_REF', 2]);
    }
  });

  it('a value two lines of the save share', async () => {
    const body = await refused([header(), line('a', 1), line('b', 1), line('a', 1)], 3);
    expect(body.code).toBe('UNIQUE_VIOLATION');
  });

  it('a hook of the app', async () => {
    const refuseB: Handler = (ctx) => { if (ctx.input.data.code.startsWith('b')) throw Object.assign(new Error('Not b'), { code: 'NOT_B', status: 422 }); };
    await refused([header(), line('a', 1), line('b', 1), line('c', 1)], 2, (r) => appHook(r, 'beforeInsert', refuseB, CANNOT_LOOK));
  });

  it('the first of two refused lines, whichever check refuses it', async () => {
    const hook = (r: Rig) => appHook(r, 'beforeInsert', (ctx) => {
      if (ctx.input.data.code.startsWith('c')) throw Object.assign(new Error('Not c'), { code: 'NOT_C', status: 422 });
    }, CANNOT_LOOK);
    const body = await refused([header(), line('a', 1), line('b', -1), line('c', 1)], 2, hook);
    expect(body.code).toBe('VALIDATION_FAILED');
  });
});

describe('[#32500] POST /batch: a save whose commit failed', () => {
  it('is not run again: it may be stored', async () => {
    const r = await rig('together');
    const driver = r.engine.getDriverForObject('t_line');
    const commit = driver.commit.bind(driver);
    driver.commit = async (transaction: unknown) => { await commit(transaction); throw new Error('connection lost'); };
    const answer = await r.batch([header(), line('a', 1), line('b', 1)]);
    expect([answer.status, answer.inserts]).toEqual([500, [2]]);
    expect(await r.lines()).toHaveLength(2);
  });
});

describe('[#32500] POST /batch: what keeps the lines one by one', () => {
  const three = [header(), line('a', 1), line('b', 1), line('c', 1)];
  /** Numbers a line after the highest one stored: wrong for every line but the first, were they stored together. */
  const number: Handler = async (ctx) => {
    const lines = await ctx.api.object('t_line').find({ where: { order: ctx.input.data.order }, fields: ['no'] });
    ctx.input.data.no = Math.max(0, ...lines.map((row: any) => row.no)) + 1;
  };

  it('a hook that can read other lines', async () => {
    for (const meta of [{}, { body: { language: 'js', source: '', capabilities: ['api.read'] } }]) {
      const { rows } = await sameSave(three, [1, 1, 1], (r) => appHook(r, 'beforeInsert', number, meta));
      expect(rows.map((row) => row.no)).toEqual([1, 2, 3]);
    }
  });

  it('a hook that reads its place in the write', async () => {
    const place = { body: { language: 'js', source: 'ctx.input.no = ctx.dispatch.index;', capabilities: [] } };
    const { rows } = await sameSave(three, [1, 1, 1], (r) => appHook(r, 'beforeInsert', (ctx) => { ctx.input.data.no = ctx.dispatch.index; }, place));
    expect(rows.map((row) => row.no)).toEqual([0, 0, 0]);
  });

  it('a hook after a row is stored: the total is current for each, and the header\'s own hooks run each time', async () => {
    const revisions = async (r: Rig) => {
      let revision = 0;
      appHook(r, 'beforeUpdate', () => { revision += 1; }, CANNOT_LOOK, 't_order');
      appHook(r, 'afterInsert', () => {}, CANNOT_LOOK);
      const { status, inserts } = await r.batch(three);
      return { status, inserts, revision };
    };
    expect(await sameEitherWay(revisions)).toEqual({ status: 200, inserts: [1, 1, 1], revision: 3 });
  });

  it('a hook that starts after the commit: the header\'s own hooks still run for each row', async () => {
    const totals = async (r: Rig) => {
      const seen: unknown[] = [];
      appHook(r, 'beforeUpdate', (ctx) => { seen.push(ctx.input.data.total); }, CANNOT_LOOK, 't_order');
      appHook(r, 'afterInsert', () => {}, { async: true });
      const { status, inserts } = await r.batch(three);
      return { status, inserts, seen };
    };
    expect(await sameEitherWay(totals)).toEqual({ status: 200, inserts: [1, 1, 1], seen: [1, 2, 3] });
  });

  // What the caller may read depends on the total the lines move, so the second
  // line decides about the third. Seen only while the lines are stored.
  const narrowReads = (where: Record<string, unknown>) => (r: Rig) => r.engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
    if (op.object === 't_order' && op.ast && !op.context?.isSystem) op.ast.where = op.ast.where ? { $and: [op.ast.where, where] } : where;
    await next();
  });

  it('a permission on the header that names the total', async () => {
    const { status, body, rows } = await sameSave(three, [3, 1, 1, 1], narrowReads({ total: { $lt: 2 } }));
    expect([status, body.failedOperation.index, rows.length]).toEqual([400, 3, 0]);
    await sameSave(three, [3, 1, 1, 1], narrowReads({ total: { $lt: 9 } }));
    await sameSave(three, [3], narrowReads({ name: { $ne: 'closed' } }));
  });

  it('and once it has, the next save of the object goes one by one at once', async () => {
    const r = await rig('together');
    narrowReads({ total: { $lt: 9 } })(r);
    expect((await r.batch(three)).inserts).toEqual([3, 1, 1, 1]);
    expect((await r.batch([header('p'), line('d', 1), line('e', 1)])).inserts).toEqual([1, 1]);
  });

  it('a save inside a transaction its caller opened: a refusal could not be taken back first', async () => {
    const kept = async (r: Rig) => {
      const { status, inserts } = await r.engine.transaction(() => r.batch([header(), line('a', 1), line('b', -1)]));
      return { status, inserts, orders: await r.engine.count('t_order', {}, SYSTEM) };
    };
    expect(await sameEitherWay(kept)).toEqual({ status: 400, inserts: [1, 1], orders: 1 });
  });

  it('a hook of the header that nothing takes back runs once', async () => {
    const calls = async (r: Rig) => {
      let called = 0;
      appHook(r, 'beforeInsert', () => { called += 1; }, {}, 't_order');
      const { status, inserts } = await r.batch([header(), line('a', 1), line('b', -1)]);
      return { status, inserts, called };
    };
    expect(await sameEitherWay(calls)).toEqual({ status: 400, inserts: [1, 1], called: 1 });
  });

  it('but not a hook that cannot look, nor the platform\'s hooks on every object', async () => {
    await sameSave(three, [3], (r) => appHook(r, 'beforeInsert', (ctx) => { ctx.input.data.no = 7; }, { body: { language: 'expression', source: '1' } }));
    await sameSave(three, [3], (r) => r.engine.registerHook('beforeInsert', () => {}));
  });

  it('a hook or a middleware registered in code for the object', async () => {
    await sameSave(three, [1, 1, 1], (r) => r.engine.registerHook('beforeInsert', () => {}, { object: 't_line' }));
    await sameSave(three, [1, 1, 1], (r) => r.engine.registerMiddleware((_op: unknown, next: () => unknown) => next(), { object: 't_line' }));
  });

  it('a field of the line computed from the total', async () => {
    const seen = { type: 'formula', returnType: 'number', expression: 'record.order.total' };
    await sameSave(three, [1, 1, 1], undefined, [ORDER, { ...LINE, fields: { ...LINE.fields, seen } }]);
  });

  it('a rule of the line that reads the total', async () => {
    const full = { name: 'full', type: 'script', severity: 'error', message: 'Full', condition: 'record.order.total > 1' };
    await sameSave(three, [1, 1, 1], undefined, [ORDER, { ...LINE, validations: [full] }]);
  });

  it('a rule of the parent that reads the total', async () => {
    const capped = { ...ORDER, validations: [{ name: 'cap', type: 'script', severity: 'error', message: 'Over the cap', condition: 'record.total > 10' }] };
    // Over the cap on the way, and under it at the end: refused, as before.
    const over = await sameSave([header(), line('a', 11), line('b', -5)], [1], undefined, [capped, { ...LINE, validations: [] }]);
    expect(over.status).toBeGreaterThanOrEqual(400);
    expect(over.rows).toEqual([]);
  });

  it('an engine that puts no roll-up off: nothing would see a rule read the total', async () => {
    const { total } = await sameSave(three, [1, 1, 1], (r) => { r.engine.deferSummaryRecompute = undefined; });
    expect(total).toBe(3);
  });
});

describe('[#46004] POST /batch: a hook with `batch: true`', () => {
  const three = [header(), line('a', 1), line('b', 2), line('c', 3)];
  const bind = (r: Rig, ...hooks: Array<{ handler: Handler; [key: string]: unknown }>) => bindHooksToEngine(r.engine, hooks.map((hook, i) => ({
    name: `batch_${i}`, object: 't_line', events: ['beforeInsert'], batch: true, ...hook,
  })) as any, { packageId: 'app' });
  /** Numbers the lines after the highest one stored, in one read. */
  const number: Handler = async (ctx) => {
    const stored = await ctx.api.object('t_line').find({ where: { order: ctx.records[0].input.order }, fields: ['no'] });
    let last = Math.max(0, ...stored.map((row: any) => row.no));
    for (const record of ctx.records) record.input.no = (last += 1);
  };
  const seen = (sizes: number[], handler: Handler = () => {}): Handler => (ctx) => { sizes.push(ctx.records.length); return handler(ctx); };

  it('reads what is stored and keeps no line by itself: the same values with one run', async () => {
    const sizes: number[] = [];
    const { rows } = await sameSave(three, [3], (r) => bind(r, { handler: seen(sizes, number) }, { events: ['afterInsert'], handler: seen(sizes) }));
    expect(rows.map((row) => row.no)).toEqual([1, 2, 3]);
    expect(sizes).toEqual([1, 1, 1, 1, 1, 1, 3, 3]);
  });

  it('gets the same through every way to create several records', async () => {
    const protocol = (r: Rig) => new ObjectStackProtocolImplementation(r.engine) as any;
    const records = (r: { id: string }) => ['a', 'b', 'c'].map((code) => ({ order: r.id, code, amount: 1 }));
    const ways: Array<(r: Rig, order: { id: string }) => Promise<unknown>> = [
      (r, order) => protocol(r).createManyData({ object: 't_line', records: records(order) }),
      (r, order) => protocol(r).insertManyData({ object: 't_line', records: records(order) }),
      async (r, order) => {
        const door = r.rest.getRoutes().find((each: any) => each.method === 'POST' && each.path === '/api/v1/data/:object/import')!;
        const res: any = { header: () => res, status: () => res, json: (body: any) => { expect(body.created).toBe(3); return res; } };
        await door.handler({ params: { object: 't_line' }, body: { format: 'json', rows: records(order) } } as any, res);
      },
      (r, order) => r.engine.insertMany('t_line', records(order), SYSTEM),
      (r, order) => r.engine.insert('t_line', records(order), SYSTEM),
    ];
    for (const way of ways) {
      const r = await rig('together');
      const sizes: number[] = [];
      bind(r, { handler: seen(sizes, number) });
      await way(r, await r.engine.insert('t_order', { name: 'o' }, SYSTEM));
      expect([sizes, (await r.lines()).map((row) => row.no)]).toEqual([[3], [1, 2, 3]]);
    }
  });

  it('beside a hook that looks for the line before: the lines go one by one, and that hook sees them', async () => {
    const sizes: number[] = [];
    const before: Handler = async (ctx) => { ctx.input.no = (await ctx.api.object('t_line').find({ where: { order: ctx.input.order } })).length; };
    const { rows } = await sameSave(three, [1, 1, 1], (r) => bind(r, { handler: seen(sizes) }, { batch: undefined, handler: before }));
    expect(rows.map((row) => row.no)).toEqual([0, 1, 2]);
    expect(new Set(sizes)).toEqual(new Set([1]));
  });

  describe('a refusal of two lines that are the same', () => {
    const twice: Handler = (ctx) => {
      const amounts = ctx.records.map((record: any) => record.input.amount);
      if (new Set(amounts).size < amounts.length) throw Object.assign(new Error('Twice'), { code: 'TWICE', status: 422 });
    };
    const same = [header(), line('a', 1), line('b', 1), line('c', 2)];

    it('stands, although one by one the save would pass', async () => {
      const r = await rig('together');
      bind(r, { handler: twice });
      const { status, body, inserts } = await r.batch(same);
      expect([status, inserts]).toEqual([422, [3, 1, 1, 1]]);
      expect(JSON.stringify(body)).toContain('Twice');
      expect(body.failedOperation ?? body.details?.failedOperation).toBeUndefined();
      expect([await r.lines(), await r.total()]).toEqual([[], undefined]);
    });

    it('stands also when it is made after the lines are stored', async () => {
      const r = await rig('together');
      bind(r, { events: ['afterInsert'], handler: twice });
      expect((await r.batch(same)).status).toBe(422);
      expect(await r.lines()).toEqual([]);
    });

    it('gives way to what the second run is refused for, which names its line', async () => {
      const r = await rig('together');
      bind(r, { handler: twice });
      const { status, body } = await r.batch([header(), line('a', 1), line('b', -1), line('c', 1)]);
      expect([status, body.code]).toEqual([400, 'VALIDATION_FAILED']);
      expect(body.failedOperation ?? body.details?.failedOperation).toEqual({ index: 2, object: 't_line' });
    });

    it('a time limit is no refusal: one by one the save passes', async () => {
      const r = await rig('together');
      const slow: Handler = (ctx) => (ctx.records.length > 1 ? new Promise<void>((done) => { setTimeout(done, 200); }) : undefined);
      bind(r, { handler: slow, timeoutMs: 30 });
      const { status, inserts } = await r.batch(three);
      expect([status, inserts]).toEqual([200, [3, 1, 1, 1]]);
    });

    it('what the hook wrote through `ctx.api` in the first run is rolled back', async () => {
      const log = { name: 't_log', label: 'Log', fields: { size: { type: 'number' } } };
      const r = await rig('together', [ORDER, LINE, log]);
      const wrote: number[] = [];
      bind(r, { timeoutMs: 1000, handler: async (ctx) => {
        await ctx.api.object('t_log').insert({ size: ctx.records.length });
        wrote.push(ctx.records.length);
        if (ctx.records.length > 1) await new Promise(() => {}); // stopped at its time limit
      } });
      const { status, inserts } = await r.batch(three);
      expect([status, inserts, wrote]).toEqual([200, [3, 1, 1, 1], [3, 1, 1, 1]]);
      expect((await r.engine.find('t_log', {}, SYSTEM)).map((row: any) => row.size)).toEqual([1, 1, 1]);
    });

    it('nor is a read that the total decides, which only shows that the lines go one by one', async () => {
      const r = await rig('together');
      const found: number[] = [];
      bind(r, { handler: async (ctx) => { found.push((await ctx.api.object('t_order').find({ where: { total: { $gt: 0 } } })).length); } });
      const { status, inserts } = await r.batch(three);
      expect([status, inserts, found]).toEqual([200, [3, 1, 1, 1], [0, 1, 1]]);
    });

    it('nor is the refusal of another hook of the save', async () => {
      const r = await rig('together');
      let runs = 0;
      bind(r, { handler: () => {} });
      r.engine.registerHook('beforeInsert', () => { if ((runs += 1) === 1) throw Object.assign(new Error('Once'), { code: 'ONCE', status: 422 }); });
      // The header is the first record that hook meets.
      expect((await r.batch(three)).status).toBe(422);
      runs = -1; // …and this time a line stored with the others
      expect((await r.batch(three)).status).toBe(200);
    });
  });

  it('a rule of the parent then judges the last total alone; one of the line still keeps them one by one', async () => {
    const capped = { ...ORDER, validations: [{ name: 'cap', type: 'script', severity: 'error', message: 'Over the cap', condition: 'record.total > 10' }] };
    const together = async (objects: unknown[], operations: unknown[]) => {
      const r = await rig('together', objects);
      bind(r, { handler: () => {} });
      const { status, inserts } = await r.batch(operations);
      return [status, inserts];
    };
    const plain = { ...LINE, validations: [] };
    expect(await together([capped, plain], [header(), line('a', 11), line('b', -5)])).toEqual([200, [2]]);
    const [status] = await together([capped, plain], [header(), line('a', 11), line('b', 5)]);
    expect(status).toBeGreaterThanOrEqual(400);
    const full = { name: 'full', type: 'script', severity: 'error', message: 'Full', condition: 'record.order.total > 100' };
    expect(await together([ORDER, { ...LINE, validations: [full] }], three)).toEqual([200, [1, 1, 1]]);
  });
});

describe('[#32500] createRunLength', () => {
  it('asks the engine only for two creates of one object in a row', () => {
    const asked: string[] = [];
    const together = (object: string) => { asked.push(object); return []; };
    const op = (object: string, action = 'create') => ({ object, action, data: {} });
    expect(createRunLength([op('a'), op('b')], 0, together)).toBe(1);
    expect(createRunLength([op('a'), op('a', 'update')], 0, together)).toBe(1);
    expect(createRunLength([op('a')], 0, together)).toBe(1);
    expect(asked).toEqual([]);
    expect(createRunLength([op('a'), op('a'), op('a'), op('b')], 0, together)).toBe(3);
    expect(createRunLength([op('a'), op('a')], 0, undefined)).toBe(1);
  });
});
