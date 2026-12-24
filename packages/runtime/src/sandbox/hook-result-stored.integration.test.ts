// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write whose `after*` hook changed `ctx.result` in a way that cannot be
 * carried back fails, and its caller is told that the write is stored exactly
 * when it is.
 *
 * The runner reads that off the open transaction (`hook-result-stored.ts`), and
 * the engine decides it by its own rule (`opensAfterAbortUnit`). So each case
 * below runs the write on a real `ObjectQL` over SQLite and compares what the
 * error says with what the store holds afterwards.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { mapDataError } from '@objectstack/types';
import { hookBodyRunnerFactory } from './body-runner.js';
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

  it('a transaction whose caller goes on and commits decides for itself, so nothing is said', async () => {
    const ql = await boot([{ name: 'shape', object: THING.name, events: ['afterInsert'], onError: 'log', body: { language: 'js', source: UNCARRIED } }]);
    let err: Row = {};
    await ql.transaction(async (trx: any) => { await write(ql, 'insert', THING.name, trx).catch((e) => { err = e; }); }, SYS.context);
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
