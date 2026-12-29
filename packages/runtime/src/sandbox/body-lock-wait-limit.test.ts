// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { lockWaitLimit } from '@objectstack/core';
import { markCalledByOther } from './action-crash-mark.js';
import { QuickJSScriptRunner, SandboxError } from './quickjs-runner.js';
import type { ScriptOrigin } from './script-runner.js';
import { markStoredWriteRefusal } from './stored-write-mark.js';

/**
 * [#44798] A body that meets a record somebody else is changing is answered
 * inside its wall limit, and an action says in plain words that nothing was
 * saved when that is so. That the database gives up in time is driver-sql's
 * (`sql-driver-lock-wait-limit.test.ts`); the whole way through the HTTP
 * door is `packages/verify/src/locked-record-action.test.ts`.
 */

const DRIVER_SENTENCE = 'It was not carried out and can be sent again.';
const PERSON_SENTENCE = 'Somebody else is working on the same records. Nothing was saved. Please try again.';
const lost = () => Object.assign(new Error(DRIVER_SENTENCE), { code: 'LOCK_CONFLICT', status: 409 });
const forever = () => new Promise<never>(() => {});

const run = (source: string, api: unknown, over: { kind?: ScriptOrigin['kind']; wallCeilingMs?: number; timeoutMs?: number; seams?: object; calledByOther?: boolean } = {}) => {
  const ctx = { input: undefined, api, ...over.seams };
  if (over.calledByOther) markCalledByOther(ctx);
  return new QuickJSScriptRunner({ wallCeilingMs: over.wallCeilingMs ?? 20_000 }).runScript(
    { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction', 'activity.append'] as never, timeoutMs: over.timeoutMs ?? 5_000 },
    ctx as never,
    { origin: { kind: over.kind ?? 'action', name: 'post', object: 'stock' } as ScriptOrigin },
  );
};
const refusalOf = async (outcome: Promise<unknown>): Promise<SandboxError> => {
  const error = await outcome.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(SandboxError);
  return error as SandboxError;
};

/** `insert` succeeds, `update` loses its lock; both note what reached them. */
function makeApi(over: Record<string, unknown> = {}) {
  const steps: string[] = [];
  const object = () => ({
    insert: async () => (steps.push('insert'), { id: 'r' }),
    update: async () => {
      steps.push('update');
      throw lost();
    },
  });
  const api = {
    object,
    beginTransaction: async () => ({ ctx: { object }, handle: 'tx', owned: true }),
    commitTransaction: async () => void steps.push('commit'),
    rollbackTransaction: async () => void steps.push('rollback'),
    ...over,
  };
  return { api, steps };
}

describe('the wall limit of a body and a record somebody else holds', () => {
  it.each(['action', 'hook'] as const)('what an %s asks of the database is asked under its limit', async (kind) => {
    const seen: Array<number | undefined> = [];
    const object = () => ({ find: async () => (seen.push(lockWaitLimit()), []) });
    const before = Date.now();
    await run(`await ctx.api.object('stock').find({}); return 1;`, { object }, { kind, wallCeilingMs: 9_000, timeoutMs: 100 });
    expect(seen).toHaveLength(1);
    expect(seen[0]! - before).toBeGreaterThanOrEqual(9_000);
    expect(seen[0]! - Date.now()).toBeLessThanOrEqual(9_000);
    expect(lockWaitLimit()).toBeUndefined();
  });

  it('past the limit the answer does not wait for the rollback, which is still asked for', async () => {
    const asked: string[] = [];
    const { api } = makeApi({
      beginTransaction: async () => ({ ctx: { object: () => ({ update: forever }) }, handle: 'tx', owned: true }),
      rollbackTransaction: () => (asked.push('rollback'), forever()),
    });
    const error = await refusalOf(
      run(`await ctx.api.transaction(async () => { await ctx.api.object('stock').update({ id: 1 }); });`, api, { wallCeilingMs: 150, timeoutMs: 100 }),
    );
    expect(error.message).toContain('exceeded');
    expect(asked).toEqual(['rollback']);
  });
});

describe('the sentence of an action that lost a lock', () => {
  const O = `ctx.api.object('stock')`;
  const LOSE = `await ${O}.update({ id: 1 });`;
  const WRITE = `await ${O}.insert({ n: 1 });`;

  it.each([
    ['as its first write', LOSE],
    ['after a write in the same transaction', `await ctx.api.transaction(async () => { ${WRITE} ${LOSE} });`],
    ['after a transaction that it rolled back itself', `try { await ctx.api.transaction(async () => { ${WRITE} throw new Error('no'); }); } catch {} ${LOSE}`],
  ])('says that nothing was saved: %s', async (_, source) => {
    const error = await refusalOf(run(source, makeApi().api));
    expect({ code: error.code, status: error.status, sentence: error.innerMessage }).toEqual({ code: 'LOCK_CONFLICT', status: 409, sentence: PERSON_SENTENCE });
  });

  const JOINED = { beginTransaction: async () => ({ ctx: { object: makeApi().api.object }, handle: 'outer', owned: false }) };
  /** An `insert` that is stored, and still answers with an error, as after a hook's change to its result was refused. */
  const refusedButStored = () => {
    const error = new Error('The insert of "stock" is stored: do not send it again.');
    markStoredWriteRefusal(error, {});
    throw error;
  };
  const STORED = { object: () => ({ ...makeApi().api.object(), insert: async () => refusedButStored() }) };
  it.each([
    ['a write outside a transaction', `${WRITE} ${LOSE}`, {}, {}],
    ['a committed transaction', `await ctx.api.transaction(async () => { ${WRITE} }); ${LOSE}`, {}, {}],
    ['a write in a transaction it only joined', `await ctx.api.transaction(async () => { ${WRITE} ${LOSE} });`, JOINED, {}],
    ['a write that was refused and is stored', `try { ${WRITE} } catch {} ${LOSE}`, STORED, {}],
    ['an entry on a timeline', `await ctx.activity.append({}); ${LOSE}`, {}, { activity: { append: async () => ({}) } }],
  ])('does not say so after %s', async (_, source, over, seams) => {
    const error = await refusalOf(run(source, makeApi(over).api, { seams }));
    expect({ code: error.code, status: error.status }).toEqual({ code: 'LOCK_CONFLICT', status: 409 });
    expect(error.innerMessage).toContain(DRIVER_SENTENCE);
  });

  it('does not say so for an action that a handler or a hook runs, which may have written before', async () => {
    const error = await refusalOf(run(LOSE, makeApi().api, { calledByOther: true }));
    expect({ code: error.code, status: error.status }).toEqual({ code: 'LOCK_CONFLICT', status: 409 });
    expect(error.innerMessage).toContain(DRIVER_SENTENCE);
  });

  it('leaves alone a sentence that a body wrote itself, and the one a hook answers', async () => {
    const own = await refusalOf(run(`throw { code: 'LOCK_CONFLICT', message: 'Ann is posting this document.' };`, makeApi().api));
    expect(own.innerMessage).toBe('Ann is posting this document.');
    const hook = await refusalOf(run(LOSE, makeApi().api, { kind: 'hook' }));
    expect(hook.innerMessage).toContain(DRIVER_SENTENCE);
  });
});
