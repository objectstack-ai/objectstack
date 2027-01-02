// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { actionBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner, SandboxError } from './quickjs-runner.js';
import type { ScriptOrigin } from './script-runner.js';

/**
 * [#45508] The time limit does not stop a run while its own commit is being
 * carried out: the answer is what became of the work. After the commit the body
 * may run its last lines, and a call it asks for then is not sent. A job's
 * commit is a call to the server's thread: `quickjs-job-worker.test.ts`.
 */

const LIMIT = 150;
const COMMIT = 400;
const STOPPED = `Action 'post' timed out: it exceeded its ${LIMIT} ms time limit while waiting on platform calls, and was stopped.`;
const MAYBE = `${STOPPED} What it wrote may be stored. Look at the record before you run it again.`;
const UNKNOWN = `Action 'post' reached its ${LIMIT} ms time limit while its work was being saved, so the result is not known. Look at the record before you run it again.`;
const IN_TX = `await ctx.api.transaction(async () => { await ctx.api.object('stock').insert({ n: 1 }); });`;

const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const forever = () => new Promise<never>(() => {});
const realNow = Date.now;
/** Put the clock `ms` ahead without waiting. */
const skip = (ms: number) => void vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ms);
afterEach(() => vi.restoreAllMocks());

function setUp(over: { commit?: () => Promise<void>; insert?: () => Promise<unknown>; find?: () => Promise<unknown>; text?: () => Promise<unknown>; mail?: () => Promise<unknown>; owned?: boolean; limit?: number } = {}) {
  const steps: string[] = [];
  const step = (name: string, run?: () => Promise<unknown>) => async () => {
    steps.push(name);
    return (await run?.()) ?? {};
  };
  const object = () => ({ insert: step('insert', over.insert), find: step('find', over.find) });
  const api = {
    object,
    beginTransaction: async () => ({ ctx: { object }, handle: 'tx', owned: over.owned ?? true }),
    commitTransaction: step('commit', over.commit ?? (() => later(COMMIT))),
    rollbackTransaction: step('rollback'),
  };
  const run = (source: string, kind: ScriptOrigin['kind'] = 'action') =>
    new QuickJSScriptRunner({ wallCeilingMs: over.limit ?? LIMIT }).runScript(
      { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction', 'email.send', 'activity.append'] as never, timeoutMs: 100 },
      { input: undefined, api, text: step('text', over.text), email: { send: step('mail', over.mail) }, activity: { append: step('entry') } } as never,
      { origin: { kind, name: 'post', object: 'stock' } as ScriptOrigin },
    );
  const refusal = async (source: string, kind?: ScriptOrigin['kind']) => {
    const error = await run(source, kind).then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(SandboxError);
    return error as SandboxError;
  };
  return { steps, run, refusal };
}

describe('a commit that is on its way when the time limit ends', () => {
  it.each(['action', 'hook'] as const)('went through: the %s runs its last lines and answers with its result', async (kind) => {
    const { steps, run } = setUp();
    expect((await run(`${IN_TX} return 'posted';`, kind)).value).toBe('posted');
    expect(steps).toEqual(['insert', 'commit']);
  });

  it('failed: that error is the answer', async () => {
    const { steps, refusal } = setUp({
      commit: () => later(COMMIT).then(() => { throw Object.assign(new Error('The database rolled this back.'), { code: 'LOCK_CONFLICT', status: 409 }); }),
    });
    const error = await refusal(IN_TX);
    expect({ code: error.code, status: error.status, sentence: error.innerMessage }).toEqual({
      code: 'LOCK_CONFLICT', status: 409, sentence: 'Somebody else is working on the same records. Nothing was saved. Please try again.',
    });
    expect(steps).toEqual(['insert', 'commit']);
  });

  it.each([
    ['awaited', `${IN_TX} await ctx.api.object('stock').insert({ n: 2 }); return 1;`],
    ['not awaited', `${IN_TX} ctx.api.object('stock').insert({ n: 2 }); return 1;`],
    ['a second transaction', `${IN_TX} ${IN_TX} return 1;`],
  ])('the body asks for another call after it: the call is not sent and the run is stopped (%s)', async (_, source) => {
    const { steps, refusal } = setUp();
    expect((await refusal(source)).innerMessage).toBe(MAYBE);
    expect(steps).toEqual(['insert', 'commit']);
  });

  it('`ctx.text` is the one exception: it is sent and waited for, and another call after it is not', async () => {
    const source = `${IN_TX} const said = await ctx.text('posted') + await ctx.text('thanks');`;
    const text = () => later(20).then(() => 'Gebucht. ');
    const said = setUp({ text });
    expect((await said.run(`${source} return said;`)).value).toBe('Gebucht. Gebucht. ');
    expect(said.steps).toEqual(['insert', 'commit', 'text', 'text']);

    const more = setUp({ text });
    expect((await more.refusal(`${source} await ctx.api.object('stock').insert({ n: 2 }); return said;`)).innerMessage).toBe(MAYBE);
    expect(more.steps).toEqual(['insert', 'commit', 'text', 'text']);
  });

  it('a `ctx.text` that never answers ends the run 20 s after the limit', async () => {
    const { refusal } = setUp({ text: () => {
      setTimeout(() => skip(19_000), 10);
      setTimeout(() => skip(21_000), 200);
      return forever();
    } });
    const began = performance.now();
    expect((await refusal(`${IN_TX} return await ctx.text('posted');`)).innerMessage).toBe(MAYBE);
    expect(performance.now() - began).toBeGreaterThanOrEqual(COMMIT + 190);
  });

  it('without a commit, a `ctx.text` past the limit is not sent', async () => {
    const { steps, refusal } = setUp({ insert: () => later(5).then(() => skip(LIMIT + 100)) });
    expect((await refusal(`await ctx.api.object('stock').insert({}); return await ctx.text('posted');`)).innerMessage).toBe(MAYBE);
    expect(steps).toEqual(['insert']);
  });

  it('another call is still waiting when it is answered: the run is stopped', async () => {
    const { refusal } = setUp({ find: forever });
    expect((await refusal(`const f = ctx.api.object('stock').find({}); ${IN_TX} await f; return 1;`)).innerMessage).toBe(MAYBE);
  });

  it('the last lines are held to the CPU budget', async () => {
    expect((await setUp().refusal(`${IN_TX} for (;;) {}`)).message).toContain('exceeded CPU budget of 100ms');
  });

  it.each([['action', UNKNOWN], ['hook', undefined]] as const)('never answers: the %s ends 20 s after the limit and does not say that it was stopped', async (kind, sentence) => {
    const { steps, refusal } = setUp({ commit: () => {
      setTimeout(() => skip(19_000), LIMIT);
      setTimeout(() => skip(21_000), LIMIT + 200);
      return forever();
    } });
    const began = performance.now();
    const error = await refusal(IN_TX, kind);
    expect(performance.now() - began).toBeGreaterThanOrEqual(LIMIT + 190);
    expect(error.innerMessage).toBe(sentence);
    expect(error.code).toBe(kind === 'action' ? 'ACTION_OUTCOME_UNKNOWN' : undefined);
    expect(error.message).toContain('it is not known whether its work is stored');
    expect(steps).toEqual(['insert', 'commit']);
  });
});

describe('a run that is over its limit before its commit goes out', () => {
  it('does not send the commit, and the transaction is rolled back', async () => {
    const { steps, refusal } = setUp({ insert: () => later(5).then(() => skip(LIMIT + 100)) });
    expect((await refusal(`${IN_TX} return 1;`)).innerMessage).toBe(`${STOPPED} Nothing it wrote was saved.`);
    expect(steps).toEqual(['insert', 'rollback']);
  });

  // The answer says that nothing was saved only where the runner knows it.
  const slow = () => later(5).then(() => skip(LIMIT + 100));
  const WRITE = `await ctx.api.object('stock').insert({ n: 1 });`;
  const READ = `await ctx.api.object('stock').find({});`;
  const lost = () => Promise.reject(new Error('The connection was lost.'));
  it.each([
    ['no write', { find: slow }, `${READ} ${READ}`, 'ACTION_TIMED_OUT'],
    ['a write in its open transaction, not answered', { insert: forever }, IN_TX, 'ACTION_TIMED_OUT'],
    ['a transaction the body rolled back', { find: slow }, `await ctx.api.transaction(async () => { ${WRITE} throw new Error('no'); }).catch(() => {}); ${READ} ${READ}`, 'ACTION_TIMED_OUT'],
    ['a read-only transaction that was committed', { find: slow, commit: async () => {} }, `await ctx.api.transaction(async () => {}); ${READ} ${READ}`, 'ACTION_TIMED_OUT'],
    ['a stored write outside a transaction', { find: slow }, `${WRITE} ${READ} ${READ}`, 'ACTION_OUTCOME_UNKNOWN'],
    ['a write outside a transaction, not answered', { insert: forever }, WRITE, 'ACTION_OUTCOME_UNKNOWN'],
    ['a write in a transaction it joined', { owned: false, find: slow }, `await ctx.api.transaction(async () => { ${WRITE} ${READ} ${READ} });`, 'ACTION_OUTCOME_UNKNOWN'],
    ['a commit that failed, and the body went on', { find: slow, commit: lost }, `await ${IN_TX.slice(6, -1)}.catch(() => {}); ${READ} ${READ}`, 'ACTION_OUTCOME_UNKNOWN'],
    ['a mail that was sent', { find: slow }, `await ctx.email.send({}); ${READ} ${READ}`, 'ACTION_OUTCOME_UNKNOWN'],
    ['a mail that was sent, not answered', { mail: forever }, `await ctx.email.send({});`, 'ACTION_OUTCOME_UNKNOWN'],
    ['a timeline entry that was sent', { find: slow }, `await ctx.activity.append({}); ${READ} ${READ}`, 'ACTION_OUTCOME_UNKNOWN'],
    ['the CPU budget, after a stored write', { limit: 30_000 }, `${WRITE} for (;;) {}`, 'ACTION_OUTCOME_UNKNOWN'],
    ['the CPU budget, with its transaction still open', { limit: 30_000 }, `await ctx.api.transaction(async () => { ${WRITE} for (;;) {} });`, 'ACTION_TIMED_OUT'],
  ] as const)('%s', async (_, over, source, code) => {
    const error = await setUp(over).refusal(`${source} return 1;`);
    expect({ code: error.code, status: error.status }).toEqual({ code, status: 500 });
    expect(error.message).toContain(source.includes('for (;;)') ? 'exceeded CPU budget' : 'exceeded wall-clock ceiling');
    expect(error.innerMessage).toContain(code === 'ACTION_TIMED_OUT' ? 'Nothing it wrote was saved.' : 'What it wrote may be stored.');
  });

  it('a joined transaction has no commit of its own to wait for', async () => {
    const { steps, refusal } = setUp({ owned: false, find: forever });
    expect((await refusal(`${IN_TX} await ctx.api.object('stock').find({});`, 'hook')).message).toContain(`exceeded wall-clock ceiling of ${LIMIT}ms`);
    expect(steps).toEqual(['insert', 'find']);
  });
});

describe('through the engine, on a database', () => {
  const STOCK = { name: 'stock', label: 'Stock', fields: { n: { type: 'number', label: 'N' } } };
  let engine: ObjectQL | undefined;
  afterEach(async () => { await engine?.destroy(); });

  /** Press the action once, with a `COMMIT` that comes `COMMIT` ms after it was asked for, and read what is stored. */
  async function press(broken: boolean) {
    const ql = (engine = new ObjectQL());
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const commit = driver.commit.bind(driver);
    driver.commit = async (trx: unknown) => {
      await later(COMMIT);
      if (!broken) return commit(trx);
      await driver.rollback(trx);
      throw new Error('The connection was lost.');
    };
    ql.registerDriver(driver as never, true);
    await ql.init();
    ql.registry.registerObject(STOCK as never);
    await driver.initObjects([STOCK] as never);
    const action = actionBodyRunnerFactory(new QuickJSScriptRunner({ wallCeilingMs: LIMIT }), { ql, appId: 'stock' } as never)({
      name: 'post', object: STOCK.name, type: 'script',
      body: { language: 'js', source: `${IN_TX} return 'posted';`, capabilities: ['api.write', 'api.transaction'], timeoutMs: 100 },
    } as never)!;
    const answer = await action({ input: {}, session: { isSystem: true }, api: ql.createContext({ isSystem: true } as never) } as never).then((value: unknown) => ({ value }), (error: Error) => ({ error: error.message }));
    return { answer, rows: (await ql.find(STOCK.name, { context: { isSystem: true } } as never)).length };
  }

  it('a commit that goes through past the limit: success, and the row is there', async () => {
    expect(await press(false)).toEqual({ answer: { value: 'posted' }, rows: 1 });
  });
  it('a commit that fails past the limit: its error, and nothing is stored', async () => {
    const { answer, rows } = await press(true);
    expect((answer as { error: string }).error).toContain('The connection was lost.');
    expect(rows).toBe(0);
  });
});
