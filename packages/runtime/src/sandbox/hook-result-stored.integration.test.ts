// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write whose `after*` hook changed `ctx.result` in a way that cannot be
 * carried back fails, and its caller is told that the write is stored exactly
 * when it is.
 *
 * The same holds for an answer of the wrong shape that the hooks of an update or
 * a delete left, which the engine refuses itself (`verb-hook-result-shape.ts`).
 *
 * Both read that off the open transaction (`sayStoredWrite`), and the engine
 * decides it by its own rule (`opensAfterAbortUnit`). So each case
 * below runs the write on a real `ObjectQL` over SQLite and compares what the
 * error says with what the store holds afterwards.
 *
 * A write that is stored is also finished: the later hooks, the other rows, the
 * roll-up, the event and what the middleware does after it run first, and then
 * the error leaves (`packages/objectql/src/stored-write-refusal.ts`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { actionsDoorAnswerOf, mapDataError } from '@objectstack/types';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

type Row = Record<string, any>;
type Verb = 'insert' | 'update' | 'delete';

const FIELDS = { name: { type: 'text', name: 'name' } };
const THING = { name: 'hrs_thing', label: 'Thing', fields: FIELDS };
const BARE = { name: 'hrs_bare', fields: FIELDS };
const OTHER = { name: 'hrs_other', label: 'Other', datasource: 'second', fields: FIELDS };
const SYS = { context: { isSystem: true } } as const;
const EVENT: Record<Verb, string> = { insert: 'afterInsert', update: 'afterUpdate', delete: 'afterDelete' };
const UNCARRIED = `ctx.result = () => 1;`;
/** A result that is carried back, and that the operation cannot answer with. */
const WRONG: Record<string, string> = { update: `ctx.result = 'done';`, delete: `ctx.result = { gone: 'yes' };` };

let engine: ObjectQL | undefined;
afterEach(async () => {
  await engine?.destroy();
  engine = undefined;
});

function sqlite(name: string, supports?: Row): SqlDriver {
  const driver = Object.assign(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), { name });
  if (supports) Object.defineProperty(driver, 'supports', { value: { ...driver.supports, ...supports } });
  return driver;
}

async function boot(hooks: Row[], opts: { supports?: Row; i18n?: unknown } = {}): Promise<ObjectQL> {
  const ql = (engine = new ObjectQL());
  const first = sqlite('first', opts.supports);
  const second = sqlite('second');
  ql.registerDriver(first as any, true);
  ql.registerDriver(second as any);
  await ql.init();
  for (const o of [THING, BARE, OTHER]) ql.registry.registerObject(o as any);
  await first.initObjects([THING, BARE]);
  await second.initObjects([OTHER]);
  for (const o of [THING, BARE, OTHER]) await ql.insert(o.name, { id: 'r1', name: 'before' }, SYS);
  const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'hrs', i18n: opts.i18n } as any);
  const bound = bindHooksToEngine(ql, hooks as any, { packageId: 'hrs', bodyRunner } as any);
  expect(bound.errors).toEqual([]);
  return ql;
}

/** One write of `verb`, and whether the store holds it. */
const write = (ql: ObjectQL, verb: Verb, object: string, context: Row): Promise<unknown> =>
  verb === 'insert' ? ql.insert(object, { id: 'r2', name: 'after' }, { context })
    : verb === 'update' ? ql.update(object, { id: 'r1', name: 'after' }, { context })
      : ql.delete(object, { where: { id: 'r1' }, context });
async function isStored(ql: ObjectQL, verb: Verb, object: string): Promise<boolean> {
  const rows = (await ql.find(object, SYS)) as Row[];
  return verb === 'delete' ? !rows.some((r) => r.id === 'r1') : rows.some((r) => r.name === 'after');
}
const says = (err: Row) => ({ message: /: do not send it again\./.test(err.message), userMessage: typeof err.userMessage === 'string' });

interface Case {
  name: string;
  stored: boolean;
  policy?: Row;
  beside?: (verb: Verb, object: string) => Row[];
  object?: string;
  supports?: Row;
  run?: (ql: ObjectQL, one: (context: Row) => Promise<unknown>) => Promise<unknown>;
}

const noop = { language: 'js', source: 'void 0;' };
const CASES: Case[] = [
  { name: '`log`, nothing else on the object', stored: true, policy: { onError: 'log' } },
  { name: '`abort`', stored: false },
  { name: '`log` with a condition', stored: false, policy: { onError: 'log', condition: 'true' } },
  { name: '`log` beside another hook that can abort', stored: false, policy: { onError: 'log' }, beside: (verb, object) => [{ name: 'other', object, events: [EVENT[verb]], priority: 900, body: noop }] },
  { name: '`log` beside a before hook', stored: false, policy: { onError: 'log' }, beside: (verb, object) => [{ name: 'first', object, events: [EVENT[verb].replace('after', 'before')], onError: 'log', body: noop }] },
  { name: '`log` beside another `log` hook', stored: true, policy: { onError: 'log' }, beside: (verb, object) => [{ name: 'other', object, events: [EVENT[verb]], onError: 'log', body: noop }] },
  { name: '`log` in the caller\'s own transaction', stored: false, policy: { onError: 'log' }, run: (ql, one) => ql.transaction((trx: any) => one(trx), SYS.context) },
  {
    name: '`log` under a transaction handle the caller rolls back', stored: false, policy: { onError: 'log' },
    run: async (ql, one) => {
      const scope = ql.createContext(SYS.context as any);
      const opened = (await scope.beginTransaction())!;
      try {
        return await one({ ...SYS.context, transaction: opened.handle });
      } finally {
        await scope.rollbackTransaction(opened.handle);
      }
    },
  },
  { name: '`abort` on an object outside the default datasource', stored: true, object: OTHER.name },
  { name: '`abort` on a driver without transactions', stored: true, supports: { transactionsUnsupported: true } },
];

describe('a change that cannot be carried back says that the write is stored exactly when it is', () => {
  const table = CASES.flatMap((c) => (['insert', 'update', 'delete'] as const).map((verb) => ({ ...c, verb })));

  it.each(table)('$verb: $name', async ({ verb, stored, policy, beside, object = THING.name, supports, run }) => {
    const hooks = [{ name: 'shape', object, events: [EVENT[verb]], body: { language: 'js', source: UNCARRIED }, ...policy }, ...(beside?.(verb, object) ?? [])];
    const ql = await boot(hooks, { supports });
    const one = (context: Row) => write(ql, verb, object, context);
    const err = (await (run ? run(ql, one) : one(SYS.context)).then(() => undefined, (e) => e)) as Row;
    expect(err?.message).toContain(`hook 'shape' changed ctx.result, but the change cannot be carried back`);
    expect(await isStored(ql, verb, object)).toBe(stored);
    expect(says(err)).toEqual({ message: stored, userMessage: stored });
  }, 30_000);

  it.each(table.filter((c) => c.verb !== 'insert'))('an answer of the wrong shape, $verb: $name', async ({ verb, stored, policy, beside, object = THING.name, supports, run }) => {
    const ql = await boot([{ name: 'shape', object, events: [EVENT[verb]], body: { language: 'js', source: WRONG[verb] }, ...policy }, ...(beside?.(verb, object) ?? [])], { supports });
    const one = (context: Row) => write(ql, verb, object, context);
    const err = (await (run ? run(ql, one) : one(SYS.context)).then(() => undefined, (e) => e)) as Row;
    expect(err).toMatchObject({ code: `${verb.toUpperCase()}_HOOK_RESULT_NOT_WRITE_SHAPE`, status: 500 });
    expect(await isStored(ql, verb, object)).toBe(stored);
    expect(says(err)).toEqual({ message: stored, userMessage: stored });
  }, 30_000);

  it('a transaction whose caller goes on and commits decides for itself, so nothing is said', async () => {
    const ql = await boot([{ name: 'shape', object: THING.name, events: ['afterInsert'], onError: 'log', body: { language: 'js', source: UNCARRIED } }]);
    let err: Row = {};
    await ql.transaction(async (trx: any) => { await write(ql, 'insert', THING.name, trx).catch((e) => { err = e; }); }, SYS.context);
    expect(says(err)).toEqual({ message: false, userMessage: false });
  });

  it.each([['a change that cannot be carried back', UNCARRIED], ['an answer of the wrong shape', WRONG.update]])('an update of a row that went away before its statement stored nothing: %s', async (_what, source) => {
    const ql = await boot([{ name: 'shape', object: THING.name, events: ['afterUpdate'], onError: 'log', body: { language: 'js', source } }]);
    const seen: unknown[] = [];
    // Another writer removes the row after the engine has read it.
    ql.registerHook('beforeUpdate', async () => { await ql.getDriverForObject(THING.name)!.delete(THING.name, 'r1'); }, { object: THING.name });
    ql.registerHook('afterUpdate', async (ctx: any) => { seen.push(ctx.result); }, { object: THING.name, priority: 1 });
    const err = (await write(ql, 'update', THING.name, SYS.context).then(() => undefined, (e) => e)) as Row;
    expect(seen).toEqual([null]);
    expect(err).toBeInstanceOf(Error);
    expect(await ql.find(THING.name, SYS)).toEqual([]);
    expect(says(err)).toEqual({ message: false, userMessage: false });
  });

  it('a read stores nothing', async () => {
    const ql = await boot([{ name: 'shape', object: THING.name, events: ['afterFind'], onError: 'log', body: { language: 'js', source: UNCARRIED } }]);
    for (const read of [ql.find(THING.name, SYS), ql.findOne(THING.name, { where: { id: 'r1' }, ...SYS })]) {
      const err = (await read.then(() => undefined, (e: unknown) => e)) as Row;
      expect(err.message).toContain('cannot be carried back');
      expect(says(err)).toEqual({ message: false, userMessage: false });
    }
  });
});

describe('what the caller is told', () => {
  const hooks = (object: string) => [{ name: 'shape', object, events: ['afterInsert', 'afterDelete'], onError: 'log', body: { language: 'js', source: UNCARRIED } }];
  const answer = async (ql: ObjectQL, verb: Verb, object: string, locale?: string) => {
    const err = (await write(ql, verb, object, { userId: 'u1', ...(locale ? { locale } : {}) }).then(() => undefined, (e) => e)) as Row;
    return { ...mapDataError(err, object), message: err.message };
  };

  it('the HTTP answer keeps its code and status and carries the sentence; the message names the object for the log', async () => {
    const ql = await boot(hooks(THING.name));
    const saved = await answer(ql, 'insert', THING.name);
    expect(saved).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR', userMessage: expect.stringMatching(/^The Thing was saved, .*Do not save it again/) } });
    expect(saved.body.error).not.toContain('hook');
    expect(saved.message).toContain('The insert of "hrs_thing" is stored: do not send it again.');
    const deleted = await answer(ql, 'delete', THING.name);
    expect(deleted.body.userMessage).toMatch(/^The Thing was deleted, /);
    expect(deleted.message).toContain('The delete of "hrs_thing" is done: do not send it again.');
  });

  it('in the caller\'s language, with the object\'s translated label or none', async () => {
    const i18n = () => ({ t: (key: string, locale: string) => (locale === 'zh-CN' && key === 'objects.hrs_thing.label' ? '物品' : key), getLocales: () => ['en', 'zh-CN'] });
    const ql = await boot([...hooks(THING.name), { ...hooks(BARE.name)[0], name: 'bare' }], { i18n });
    expect((await answer(ql, 'insert', THING.name, 'zh-CN')).body.userMessage).toMatch(/^该物品已保存/);
    const bare = await answer(ql, 'insert', BARE.name);
    expect(bare.body.userMessage).toMatch(/^The record was saved/);
    expect(bare.body.userMessage).not.toContain(BARE.name);
  });
});

describe('a stored write is finished before its refusal leaves', () => {
  const TEAM = { name: 'hrs_team', label: 'Team', fields: { name: FIELDS.name, total: { type: 'summary', name: 'total', summaryOperations: { object: 'hrs_task', field: 'points', function: 'sum' } } } };
  const TASK = { name: 'hrs_task', label: 'Task', fields: { ...FIELDS, points: { type: 'number', name: 'points' }, team: { type: 'lookup', name: 'team', reference: 'hrs_team' } } };
  const LOG = { onError: 'log' };
  const SHAPE = (extra: Row = {}): Row => ({ name: 'shape', object: TASK.name, events: Object.values(EVENT), body: { language: 'js', source: UNCARRIED }, ...LOG, ...extra });

  /** What ran for a write, in the order it ran: a later hook, the event, the middleware's own step, the release of secret handles. */
  let ran: Array<string | number | undefined>;
  let later: ((ctx: Row) => unknown) | undefined;

  /** Two tasks of 1 and 2 points on one team, the hooks, and after them a hook registered in code, as the platform's own are. */
  async function team(hooks: Row[], supports?: Row): Promise<ObjectQL> {
    const ql = (engine = new ObjectQL());
    const driver = sqlite('first', supports);
    ql.registerDriver(driver as any, true);
    await ql.init();
    for (const o of [TEAM, TASK, THING]) ql.registry.registerObject(o as any);
    await driver.initObjects([TEAM, TASK, THING] as any);
    await ql.insert(TEAM.name, { id: 't', name: 'team' }, SYS);
    await ql.insert(TASK.name, [{ id: 'a', name: 'before', points: 1, team: 't' }, { id: 'b', name: 'before', points: 2, team: 't' }], SYS);
    const runner = new QuickJSScriptRunner();
    ql.setDefaultBodyRunner(hookBodyRunnerFactory(runner, { ql, appId: 'hrs' } as any));
    expect(bindHooksToEngine(ql, hooks as any, { packageId: 'hrs' } as any).errors).toEqual([]);
    ran = [];
    later = undefined;
    for (const event of Object.values(EVENT)) {
      ql.registerHook(event, async (ctx: any) => {
        // The result as the engine made it: the refused change left nothing on it.
        ran.push(`later hook, ${typeof ctx.result === 'object' && ctx.result ? ctx.result.name : ctx.result}`);
        await later?.(ctx);
      }, { object: TASK.name, priority: 100 });
    }
    ql.registerMiddleware(async (ctx: any, next) => { await next(); if (ctx.object === TASK.name && ['insert', 'update', 'delete', 'purge'].includes(ctx.operation)) ran.push('middleware'); });
    ql.setRealtimeService({ publish: async (e: Row) => { if (e.object === TASK.name) ran.push(`event ${e.type}`); } } as any);
    const release = (ql as any).releaseSecretHandles.bind(ql);
    vi.spyOn(ql as any, 'releaseSecretHandles').mockImplementation(async (...a: any[]) => { if (a[0] === TASK.name) ran.push(`handles, ${a[3]}`); return release(...a); });
    return ql;
  }
  const total = async (ql: ObjectQL): Promise<number> => ((await ql.findOne(TEAM.name, { where: { id: 't' }, ...SYS })) as Row).total;
  const names = async (ql: ObjectQL): Promise<Row> =>
    Object.fromEntries(((await ql.find(TASK.name, { orderBy: [{ field: 'id', order: 'asc' }], ...SYS })) as Row[]).map((r) => [r.id, r.name]));
  const refusal = (write: Promise<unknown>): Promise<Row> => write.then((v) => ({ answered: v }), (e) => e as Row);

  const each = { where: { team: 't' }, multi: true, ...SYS };
  const WRITES: Array<{ what: string; run: (ql: ObjectQL) => Promise<unknown>; says: string; names: Row; total: number; ran: string[] }> = [
    { what: 'create', run: (ql) => ql.insert(TASK.name, { id: 'c', name: 'after', points: 4, team: 't' }, SYS), says: 'insert of "hrs_task" is stored',
      names: { a: 'before', b: 'before', c: 'after' }, total: 7, ran: ['later hook, after', 'event data.record.created', 'middleware'] },
    { what: 'update', run: (ql) => ql.update(TASK.name, { id: 'a', name: 'after', points: 5 }, SYS), says: 'update of "hrs_task" is stored',
      names: { a: 'after', b: 'before' }, total: 7, ran: ['later hook, after', 'event data.record.updated', 'handles, retired', 'middleware'] },
    { what: 'delete', run: (ql) => ql.delete(TASK.name, { where: { id: 'a' }, ...SYS }), says: 'delete of "hrs_task" is done',
      names: { b: 'before' }, total: 2, ran: ['later hook, true', 'handles, retired', 'event data.record.deleted', 'middleware'] },
    // `permanent: true` runs as the operation `purge`, and dispatches what a delete does.
    { what: 'delete, permanent', run: (ql) => ql.delete(TASK.name, { where: { id: 'a' }, permanent: true, ...SYS }), says: 'delete of "hrs_task" is done',
      names: { b: 'before' }, total: 2, ran: ['later hook, true', 'handles, retired', 'event data.record.deleted', 'middleware'] },
    { what: 'create, two rows', run: (ql) => ql.insert(TASK.name, [{ id: 'c', name: 'c', points: 4, team: 't' }, { id: 'd', name: 'd', points: 8, team: 't' }], SYS), says: 'insert of "hrs_task" is stored',
      names: { a: 'before', b: 'before', c: 'c', d: 'd' }, total: 15, ran: ['later hook, c', 'later hook, d', 'event data.record.created', 'event data.record.created', 'middleware'] },
    { what: 'update, every match', run: (ql) => ql.update(TASK.name, { name: 'after', points: 5 }, each), says: 'update of "hrs_task" is stored',
      names: { a: 'after', b: 'after' }, total: 10, ran: ['later hook, after', 'later hook, after', 'event data.records.updated', 'handles, retired', 'middleware'] },
    { what: 'delete, every match', run: (ql) => ql.delete(TASK.name, each), says: 'delete of "hrs_task" is done',
      names: {}, total: 0, ran: ['later hook, undefined', 'later hook, undefined', 'handles, retired', 'event data.records.deleted', 'middleware'] },
  ];
  const WHERE: Array<{ where: string; hook: Row; supports?: Row }> = [
    { where: 'every hook logs, at the default priority', hook: {} },
    { where: 'every hook logs, at priority 50', hook: { priority: 50 } },
    { where: '`abort` on a driver without transactions', hook: { onError: 'abort' }, supports: { transactionsUnsupported: true } },
  ];

  it.each(WRITES.flatMap((w) => WHERE.map((x) => ({ ...w, ...x }))))('$what: $where', async ({ run, hook, supports, ...expected }) => {
    const ql = await team([SHAPE(hook)], supports);
    const err = await refusal(run(ql));
    expect(err.message).toContain(`hook 'shape' changed ctx.result, but the change cannot be carried back`);
    expect(err.message).toContain(`The ${expected.says}: do not send it again.`);
    expect(err.userMessage).toMatch(/^The Task was (saved|deleted), /);
    expect({ ran, names: await names(ql), total: await total(ql) }).toEqual({ ran: expected.ran, names: expected.names, total: expected.total });
  }, 30_000);

  const byId = WRITES.filter((w) => ['update', 'delete', 'delete, permanent'].includes(w.what));
  const wrong = (extra: Row = {}): Row => SHAPE({ body: { language: 'js', source: `ctx.result = ctx.event === 'afterDelete' ? { gone: 'yes' } : 'done';` }, ...extra });

  it.each(byId.flatMap((w) => WHERE.map((x) => ({ ...w, ...x }))))('an answer of the wrong shape, $what: $where', async ({ run, hook, supports, ...expected }) => {
    const ql = await team([wrong({ priority: 200, ...hook })], supports);
    const err = await refusal(run(ql));
    expect(err.code).toBe(`${expected.what === 'update' ? 'UPDATE' : 'DELETE'}_HOOK_RESULT_NOT_WRITE_SHAPE`);
    expect(err.message).toContain(`The ${expected.says}: do not send it again.`);
    expect(err.userMessage).toMatch(/^The Task was (saved|deleted), /);
    const after = expected.ran.filter((r) => !r.startsWith('later hook'));
    expect({ ran: ran.filter((r) => !String(r).startsWith('later hook')), names: await names(ql), total: await total(ql) })
      .toEqual({ ran: after, names: expected.names, total: expected.total });
  }, 30_000);

  it('a write by predicate answers its count, whatever a hook leaves on a row', async () => {
    const ql = await team([wrong()]);
    expect(await ql.update(TASK.name, { name: 'after', points: 5 }, each)).toBe(2);
    expect(await ql.delete(TASK.name, each)).toBe(2);
  });

  it.each(['a change that cannot be carried back', 'an answer of the wrong shape'])('where the write can still roll back, the refusal leaves at once and takes everything with it: %s', async (what) => {
    const shape = what.startsWith('a change') ? SHAPE : wrong;
    for (const { run } of shape === SHAPE ? WRITES : byId) {
      const ql = await team([shape({ onError: 'abort' })]);
      expect(says(await refusal(run(ql)))).toEqual({ message: false, userMessage: false });
      // A wrong shape is seen once every hook has run; nothing else has.
      const done = shape === SHAPE ? ran : ran.filter((r) => !String(r).startsWith('later hook'));
      expect({ ran: done, names: await names(ql), total: await total(ql) }).toEqual({ ran: ran.filter((r) => r === 'handles, refused'), names: { a: 'before', b: 'before' }, total: 3 });
      await ql.destroy();
    }
  }, 60_000);

  describe('the caller is told of the stored write, whatever fails after the refusal', () => {
    const create = WRITES[0].run;
    const told = async (ql: ObjectQL, write = create) => {
      const err = await refusal(write(ql));
      expect(err.message).toContain(`hook 'shape' changed ctx.result`);
      expect(says(err)).toEqual({ message: true, userMessage: true });
    };

    it('a later hook throws', async () => {
      const ql = await team([SHAPE()]);
      later = () => { throw new Error('later'); };
      await told(ql);
      expect(ran).toEqual(['later hook, after', 'handles, refused']);
    });

    it('a roll-up cannot be recomputed', async () => {
      const ql = await team([SHAPE()]);
      vi.spyOn(ql as any, 'recomputeSummaries').mockResolvedValue([{ childObject: TASK.name, parentObject: TEAM.name, parentId: 't', field: 'total', error: new Error('x') }]);
      await told(ql);
      expect(ran).toContain('event data.record.created');
    });

    it('a second hook is refused as well', async () => {
      const ql = await team([SHAPE(), SHAPE({ name: 'second' })]);
      await told(ql);
      expect(ran).toEqual(WRITES[0].ran);
    });

    it('the hook had thrown before it, and `retryPolicy` ran it again', async () => {
      const ql = await team([SHAPE({
        retryPolicy: { maxRetries: 3, backoffMs: 1 },
        body: { language: 'js', source: `if (!ctx.result.again) { ctx.result.again = 1; ${UNCARRIED} }` },
      })]);
      await told(ql);
      expect(ran).toEqual(WRITES[0].ran);
    });

    it('an `async` hook beside it does not wait, and says nothing', async () => {
      const ql = await team([SHAPE({ name: 'beside', async: true, priority: 1 }), SHAPE()]);
      await told(ql);
      await ql.destroy();
      const alone = await team([SHAPE({ async: true })]);
      expect(await create(alone)).toMatchObject({ id: 'c', name: 'after' });
    });

    it('two writes at once are each told of their own', async () => {
      const ql = await team([SHAPE({ body: { language: 'js', source: `if (ctx.result.name === 'c') { ${UNCARRIED} }` } })]);
      const [refused, answered] = await Promise.all(['c', 'd'].map((id) => refusal(ql.insert(TASK.name, { id, name: id, points: 1, team: 't' }, SYS))));
      expect(says(refused)).toEqual({ message: true, userMessage: true });
      expect(answered).toMatchObject({ answered: { id: 'd' } });
    });
  });

  describe('a write made inside another reports to the one who made it', () => {
    const INNER = `await ctx.api.object('hrs_task').insert({ id: 'c', name: 'after', points: 4, team: 't' });`;
    const body = (source: string): Row => ({ language: 'js', capabilities: ['api.write'], source });
    const outer = (hook: Row): Row => ({ name: 'outer', object: THING.name, events: ['afterInsert'], ...hook });
    const create = (ql: ObjectQL): Promise<Row> => refusal(ql.insert(THING.name, { id: 'r2', name: 'outer' }, SYS));
    const NO_UNIT = { transactionsUnsupported: true };

    it.each([
      ['a body', outer({ body: body(`try { ${INNER} } catch (e) { ctx.result = { ...ctx.result, name: /do not send it again/.test(e.message) ? 'told' : 'not told' }; }`) })],
      ['a handler', outer({ handler: async (ctx: Row) => { ctx.result.name = says(await refusal(ctx.api.object('hrs_task').insert({ id: 'c', name: 'after', points: 4, team: 't' }))).message ? 'told' : 'not told'; } })],
    ])('%s that catches it goes on, and the outer write is answered', async (_who, hook) => {
      const ql = await team([SHAPE(), hook], NO_UNIT);
      expect(await create(ql)).toMatchObject({ answered: { id: 'r2', name: 'told' } });
      expect({ ran, total: await total(ql) }).toEqual({ ran: WRITES[0].ran, total: 7 });
    });

    it.each([
      ['a body', outer({ body: body(INNER) })],
      ['a handler', outer({ handler: async (ctx: Row) => { await ctx.api.object('hrs_task').insert({ id: 'c', name: 'after', points: 4, team: 't' }); } })],
      ['a body before the write', outer({ events: ['beforeInsert'], body: body(INNER) })],
    ])('%s that lets it leave fails the outer write, which is not told that it is stored', async (_who, hook) => {
      const ql = await team([SHAPE(), hook], NO_UNIT);
      const err = await create(ql);
      expect(err.message).toContain('The insert of "hrs_task" is stored');
      expect(err.message).not.toContain(THING.name);
      expect(mapDataError(err as any, THING.name)).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' } });
      expect(err).not.toHaveProperty('userMessage');
      expect({ ran, total: await total(ql) }).toEqual({ ran: WRITES[0].ran, total: 7 });
    });

    it('an answer of the wrong shape is told to the hook that made the write, and not to the outer caller', async () => {
      const update = `await ctx.api.object('hrs_task').update({ id: 'a', name: 'after', points: 5 });`;
      const caught = await team([wrong(), outer({ body: body(`try { ${update} } catch (e) { ctx.result = { ...ctx.result, name: e.code + (/do not send it again/.test(e.message) ? ', told' : ''  ) }; }`) })], NO_UNIT);
      expect(await create(caught)).toMatchObject({ answered: { id: 'r2', name: 'UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE, told' } });
      await caught.destroy();
      const ql = await team([wrong(), outer({ body: body(update) })], NO_UNIT);
      const err = await create(ql);
      expect(err.message).toContain('The update of "hrs_task" is stored');
      expect(err).not.toHaveProperty('userMessage');
      expect(await names(ql)).toEqual({ a: 'after', b: 'before' });
    });

    it('a child whose delete is refused stops the delete of its parent, which is not told that it is done', async () => {
      const ql = await team([SHAPE()], NO_UNIT);
      ql.registry.registerObject({ ...TASK, fields: { ...TASK.fields, team: { ...TASK.fields.team, deleteBehavior: 'cascade' } } } as any);
      const err = await refusal(ql.delete(TEAM.name, { where: { id: 't' }, ...SYS }));
      expect(err.message).toContain('The delete of "hrs_task" is done');
      expect(err).not.toHaveProperty('userMessage');
      expect(await ql.findOne(TEAM.name, { where: { id: 't' }, ...SYS })).toMatchObject({ id: 't' });
    });

    it.each([
      ['a body', body(INNER)],
      ['a body that passes it on', body(`try { ${INNER} } catch (e) { throw e; }`)],
    ])('an action answers it at its door: %s', async (_who, source) => {
      const ql = await team([SHAPE()]);
      const action = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'hrs' } as any)({ name: 'go', object: THING.name, body: source })!;
      const err = await refusal(action({ record: {}, params: {}, executionContext: SYS.context, session: {} }));
      expect(actionsDoorAnswerOf(err)).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error', userMessage: expect.stringMatching(/^The Task was saved, /) });
      expect({ ran, total: await total(ql) }).toEqual({ ran: WRITES[0].ran, total: 7 });
    });
  });
});

describe('once a body has run out of time, nothing it does counts: the stored rows', () => {
  const NOTE = { name: 'hrs_note', label: 'Note', fields: { ...FIELDS, note: { type: 'text', name: 'note' }, n: { type: 'number', name: 'n' } } };
  const GATE = { name: 'hrs_gate', label: 'Gate', fields: FIELDS };
  /** Names its zone, so that a body starts in the tick its hook does. */
  const AS = { context: { isSystem: true, timezone: 'UTC' } } as const;
  const READ = `await ctx.api.object('hrs_gate').findOne({ where: { id: 'g' } });`;
  const WAITING = Symbol.for('objectstack.hookRunWait');

  /** The bodies' runs, each with what says whether its hook still waits for it, and the contexts they ran on. */
  let runs: Array<{ ended: Promise<void>; wait?: { over: boolean }; ctx: Row }>;
  /** The gate's readers that wait. `open` waits for every run to be there, lets them go on, and is over when they have ended. */
  let held: Array<() => void>;
  let reads: number;
  const open = async (): Promise<void> => {
    await vi.waitFor(() => expect(reads).toBe(runs.length), { timeout: 10_000, interval: 5 });
    for (const go of held.splice(0)) go();
    await Promise.all(runs.map((r) => r.ended));
  };

  const WHEN = ['while a later before hook runs', 'after the before hooks'] as const;
  const BETWEEN = 'between two attempts';

  /** Rows `a` and `b`, the hook, and the gate: opened at `when`, or never shut. The test itself opens it `BETWEEN`, and it stays open. */
  async function gated(event: string, source: string, policy: Row, when?: (typeof WHEN)[number] | typeof BETWEEN): Promise<ObjectQL> {
    const ql = (engine = new ObjectQL());
    const driver = sqlite('first');
    ql.registerDriver(driver as any, true);
    await ql.init();
    for (const o of [NOTE, GATE]) ql.registry.registerObject(o as any);
    await driver.initObjects([NOTE, GATE] as any);
    await ql.insert(GATE.name, { id: 'g', name: 'gate' }, AS);
    await ql.insert(NOTE.name, ['a', 'b'].map((id) => ({ id, name: 'before', note: 'kept', n: 1 })), AS);
    [runs, held, reads] = [[], [], 0];
    ql.registerHook('afterFind', async () => {
      reads += 1;
      if (when && !(when === BETWEEN && reads > 1)) await new Promise<void>((resolve) => { held.push(resolve); });
    }, { object: GATE.name });
    const factory = hookBodyRunnerFactory(new QuickJSScriptRunner({ hookTimeoutMs: 5_000 }), { ql, appId: 'hrs' } as any);
    const bodyRunner = (hook: any) => {
      const handler = factory(hook);
      return handler && ((ctx: any) => {
        const run = handler(ctx);
        runs.push({ ended: run.catch(() => {}), wait: ctx[WAITING], ctx });
        return run;
      });
    };
    const hooks: Row[] = [{ name: 'slow', object: NOTE.name, events: [event], body: { language: 'js', source, capabilities: ['api.read'] }, ...policy }];
    if (when === WHEN[0]) hooks.push({ name: 'next', object: NOTE.name, events: [event], priority: 900, handler: open });
    if (when === WHEN[1]) {
      // The engine's last step before the statement.
      const step = (ql as any).persistSecretRows.bind(ql);
      vi.spyOn(ql as any, 'persistSecretRows').mockImplementation(async (...args: unknown[]) => { await open(); return step(...args); });
    }
    expect(bindHooksToEngine(ql, hooks as any, { packageId: 'hrs', bodyRunner } as any).errors).toEqual([]);
    return ql;
  }
  const rowsOf = async (ql: ObjectQL): Promise<Row> =>
    Object.fromEntries(((await ql.find(NOTE.name, { orderBy: [{ field: 'id', order: 'asc' }], ...AS })) as Row[]).map((r) => [r.id, [r.name, r.note, r.n]]));

  const KEPT = ['before', 'kept', 1];
  const WRITES = [
    { what: 'create', event: 'beforeInsert', id: `id: 'c', `, run: (ql: ObjectQL) => ql.insert(NOTE.name, { id: 'c', name: 'sent', n: 1 }, AS),
      stored: { a: KEPT, b: KEPT, c: ['sent', null, 1] }, rows: ['c'] },
    { what: 'update by id', event: 'beforeUpdate', id: '', run: (ql: ObjectQL) => ql.update(NOTE.name, { id: 'a', name: 'sent' }, AS),
      stored: { a: ['sent', 'kept', 1], b: KEPT }, rows: ['a'] },
    { what: 'update by `where`', event: 'beforeUpdate', id: '', run: (ql: ObjectQL) => ql.update(NOTE.name, { name: 'sent' }, { where: { id: 'a' }, ...AS }),
      stored: { a: ['sent', 'kept', 1], b: KEPT }, rows: ['a'] },
    { what: 'bulk update', event: 'beforeUpdate', id: '', run: (ql: ObjectQL) => ql.update(NOTE.name, { name: 'sent' }, { where: { n: 1 }, multi: true, ...AS }),
      stored: { a: ['sent', 'kept', 1], b: ['sent', 'kept', 1] }, rows: ['a', 'b'] },
  ];
  const FORMS = [
    { form: 'ctx.input.x = value', source: () => `ctx.input.note = 'late';` },
    { form: 'ctx.input.data = { x: value }', source: (id: string) => `ctx.input.data = { ${id}note: 'late' };` },
    { form: 'return { x: value }', source: () => `return { note: 'late' };` },
  ];
  const LATE = { onError: 'log', timeoutMs: 20 };

  it.each(WRITES.flatMap((w) => FORMS.flatMap((f) => WHEN.map((when) => ({ ...w, ...f, when })))))(
    '$what, $form, $when', async ({ event, id, run, stored, source, when }) => {
      const ql = await gated(event, `${READ} ${source(id)}`, LATE, when);
      await run(ql);
      expect(runs.map((r) => r.wait?.over)).toEqual(runs.map(() => true));
      expect(await rowsOf(ql)).toEqual(stored);
      expect(JSON.stringify(runs.map((r) => r.ctx.input))).not.toContain('late');
    }, 30_000);

  it.each(WHEN)('update by `where`, another key of ctx.input, %s', async (when) => {
    const { event, run, stored } = WRITES[2];
    const ql = await gated(event, `${READ} ctx.input.id = 'b';`, LATE, when);
    await run(ql);
    expect(await rowsOf(ql)).toEqual(stored);
    expect(runs.map((r) => r.ctx.input.id)).toEqual(['a']);
  }, 30_000);

  it.each([
    { what: 'create', event: 'beforeInsert', run: WRITES[0].run, stored: { a: KEPT, b: KEPT, c: ['sent', null, 2] } },
    { what: 'update by id', event: 'beforeUpdate', run: (ql: ObjectQL) => ql.update(NOTE.name, { id: 'a', name: 'sent', n: 1 }, AS), stored: { a: ['sent', 'kept', 2], b: KEPT } },
  ])('$what: the first attempt ends late, and the second one is stored once', async ({ event, run, stored }) => {
    // The first attempt takes all of `timeoutMs`, which leaves the second one enough on a slow machine.
    const ql = await gated(event, `${READ} ctx.input.n += 1;`, { onError: 'abort', timeoutMs: 1_000, retryPolicy: { maxRetries: 1, backoffMs: 300 } }, BETWEEN);
    const written = run(ql);
    await vi.waitFor(() => expect(runs[0]?.wait?.over).toBe(true), { timeout: 10_000, interval: 5 });
    await open();
    await written;
    expect(runs).toHaveLength(2);
    expect(await rowsOf(ql)).toEqual(stored);
  }, 30_000);

  it.each(WRITES.flatMap((w) => FORMS.map((f) => ({ ...w, ...f }))))(
    'CONTROL: a run that ends in time writes: $what, $form', async ({ event, id, run, source, rows }) => {
      const ql = await gated(event, `${READ} ${source(id)}`, { onError: 'abort', timeoutMs: 5_000 });
      await run(ql);
      const stored = await rowsOf(ql);
      expect(rows.map((r) => stored[r][1])).toEqual(rows.map(() => 'late'));
    }, 30_000);
});
